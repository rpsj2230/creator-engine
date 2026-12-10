"""The presenter workflow's graphics-card step (.github/workflows/presenter.yml).

Before GitHub's own runners start, the lip-sync parts waiting are offered to
free graphics cards, in this order, each only when its repository secrets are
set (GPU_PROVIDERS, worked out by the workflow from the secrets' presence):

  Modal  (MODAL_TOKEN_ID, MODAL_TOKEN_SECRET)    modal run modal_app.py
  Colab  (COLAB_CREDENTIALS)                      colab run --gpu T4
  Kaggle (KAGGLE_USERNAME, KAGGLE_API_TOKEN)      a private notebook, pushed

(the order comes from the app: Colab starts at once, Kaggle's queue holds a
run for about 30 minutes first)

For each, the app (/api/render/presenter-gpu) decides whether it is tried now
(its keys, its free allowance, a rest after a failure) and gives a key for
that run only. The step then watches: when every part is made, it ends; when
the provider does not start in time (START_MINUTES), goes silent, or ends
with parts left, the run is ended (its parts are offered again) and the next
provider is tried. Whatever is left goes to GitHub's runners: the number of
jobs they need is written to the step's outputs (workers, matrix).

The log shows providers, counts, times and the first 8 characters of ids,
never a key (each is masked for GitHub too).
"""
import json
import os
import re
import shutil
import signal
import subprocess
import sys
import tempfile
import time
import urllib.error
import urllib.request

APP_URL = os.environ.get("APP_URL", "").rstrip("/")
SECRET = os.environ.get("CRON_SECRET", "")
HAVE = [p for p in os.environ.get("GPU_PROVIDERS", "").split(",") if p]
TOOLS = os.environ.get("GPU_TOOLS", "")
HERE = os.path.dirname(os.path.abspath(__file__))
STARTED = time.time()
# The job may run 330 minutes; watching stops in time to hand over to GitHub.
WATCH_UNTIL = STARTED + float(os.environ.get("GPU_WATCH_MINUTES") or 290) * 60
POLL_SECONDS = 60
# Keep in step with src/lib/media/presenter-gpu-core.ts.
START_MINUTES = {"modal": 30, "colab": 30, "kaggle": 60}
SILENT_MINUTES = 20
RUN_MINUTES = 240
NAMES = {"modal": "Modal", "kaggle": "Kaggle", "colab": "Google Colab"}


def log(message):
    print(message, flush=True)


def mask(value):
    if value:
        print(f"::add-mask::{value}", flush=True)


def app(action, **payload):
    body = json.dumps({"action": action, **payload}).encode()
    req = urllib.request.Request(f"{APP_URL}/api/render/presenter-gpu", data=body, method="POST", headers={
        "Authorization": f"Bearer {SECRET}",
        "Content-Type": "application/json",
        "User-Agent": "creator-engine-github",
    })
    try:
        with urllib.request.urlopen(req, timeout=60) as res:
            return json.loads(res.read().decode() or "{}")
    except urllib.error.HTTPError as error:
        try:
            said = json.loads(error.read().decode() or "{}").get("error", "")
        except ValueError:
            said = ""
        raise RuntimeError(f"{action}: HTTP {error.code} {said}".strip()) from None


# What each provider's tool is given: the machine's basics and that
# provider's own keys, never CRON_SECRET or another provider's keys.
BASICS = ("PATH", "HOME", "LANG", "TMPDIR", "RUNNER_TEMP", "PYTHONIOENCODING", "SSL_CERT_FILE", "REQUESTS_CA_BUNDLE",
          "HTTPS_PROXY", "HTTP_PROXY", "NO_PROXY", "https_proxy", "http_proxy", "no_proxy")
OWN_KEYS = {
    "modal": ("MODAL_TOKEN_ID", "MODAL_TOKEN_SECRET"),
    "kaggle": ("KAGGLE_USERNAME", "KAGGLE_API_TOKEN", "KAGGLE_KEY"),
    "colab": (),
}


def provider_env(provider):
    env = {k: v for k, v in os.environ.items() if k in BASICS or k.startswith("LC_")}
    for name in OWN_KEYS.get(provider, ()):
        if os.environ.get(name):
            env[name] = os.environ[name]
    return env


def tool(name):
    path = os.path.join(TOOLS, name) if TOOLS else name
    return path if (not TOOLS or os.path.exists(path)) else name


def tidy(text):
    """A provider's output for the public log: no links, no long lines."""
    return re.sub(r"https?://\S+", "<link>", text)[:300]


class Launch:
    """A provider's run started from here: a process to watch (Modal, Colab)
    or a notebook to ask about (Kaggle)."""

    def __init__(self, provider, folder):
        self.provider = provider
        self.folder = folder
        self.process = None
        self.output = os.path.join(folder, "output.log")
        self.kernel = None
        self.env = provider_env(provider)
        self.launched = time.time()
        self.state = None

    def ended(self):
        """Why it ended on the provider's side, or None while it runs."""
        if self.process is not None:
            code = self.process.poll()
            return None if code is None else f"its process ended (exit {code})"
        # Just after a push, Kaggle may still show the previous version's status.
        if self.kernel and time.time() - self.launched > 150:
            run = subprocess.run([tool("kaggle"), "kernels", "status", self.kernel], capture_output=True, text=True, env=self.env, timeout=120)
            # 'owner/slug has status "KernelWorkerStatus.COMPLETE"'; anything
            # else (a network error, say) is not taken as the notebook's state.
            found = re.search(r'has status "([^"]+)"', run.stdout)
            state = found.group(1).lower() if found else ""
            if state and state != self.state:
                # Each change once, with the minutes since the push (queue, run, end).
                self.state = state
                log(f"  {self.provider}: notebook {state.split('.')[-1]} after {round((time.time() - self.launched) / 60)} min")
            for word in ("error", "cancel", "complete"):
                if word in state:
                    return f"the notebook's status is {word}"
        return None

    def stop(self):
        if self.process is not None and self.process.poll() is None:
            self.process.send_signal(signal.SIGINT)
            try:
                self.process.wait(timeout=120)
            except subprocess.TimeoutExpired:
                self.process.kill()
        if self.provider == "colab":
            subprocess.run([tool("colab"), "--auth", "adc", "stop", "--all"], capture_output=True, env=self.env, timeout=180)
        if os.path.exists(self.output):
            with open(self.output, errors="replace") as f:
                lines = [line for line in f.read().splitlines() if line.strip()]
            for line in lines[-12:]:
                log(f"  {self.provider}: {tidy(line)}")
        shutil.rmtree(self.folder, ignore_errors=True)


def bootstrap(folder, provider, run, key, mode="work"):
    """remote_run.py with this run's settings filled in."""
    with open(os.path.join(HERE, "remote_run.py")) as f:
        source = f.read()
    config = {
        "app": APP_URL, "key": key, "run": run, "provider": provider, "minutes": RUN_MINUTES, "mode": mode,
        "repo": os.environ["GITHUB_REPOSITORY"], "sha": os.environ["GITHUB_SHA"],
    }
    marker = "CONFIG = {}  # filled in by gpu_chain.py"
    if source.count(marker) != 1:
        raise RuntimeError("remote_run.py has no settings line")
    path = os.path.join(folder, "remote_run.py")
    with open(path, "w") as f:
        f.write(source.replace(marker, f"CONFIG = {json.dumps(config)}"))
    os.chmod(path, 0o600)
    return path


def launch(provider, run, key, mode="work"):
    folder = tempfile.mkdtemp(prefix=f"gpu-{provider}-")
    os.chmod(folder, 0o700)
    started = Launch(provider, folder)
    env = started.env
    try:
        if provider == "modal":
            env.update(APP_URL=APP_URL, PRESENTER_KEY=key, PRESENTER_RUN=run, PRESENTER_RUN_MINUTES=str(RUN_MINUTES),
                       PRESENTER_MODE=mode)
            with open(started.output, "w") as out:
                started.process = subprocess.Popen([tool("modal"), "run", os.path.join(HERE, "modal_app.py")],
                                                   stdout=out, stderr=subprocess.STDOUT, env=env)
        elif provider == "kaggle":
            user = os.environ["KAGGLE_USERNAME"]
            bootstrap(folder, provider, run, key, mode)
            slug = "creator-engine-presenter"
            meta = {
                "id": f"{user}/{slug}", "title": slug, "code_file": "remote_run.py", "language": "python",
                "kernel_type": "script", "is_private": "true", "enable_gpu": "true", "enable_internet": "true",
                "machine_shape": "NvidiaTeslaT4", "dataset_sources": [], "competition_sources": [], "kernel_sources": [],
                "model_sources": [],
            }
            with open(os.path.join(folder, "kernel-metadata.json"), "w") as f:
                json.dump(meta, f)
            push = subprocess.run([tool("kaggle"), "kernels", "push", "-p", folder, "--accelerator", "NvidiaTeslaT4",
                                   # A ceiling, should the worker not end itself: its time and the set-up.
                                   "-t", str((RUN_MINUTES + START_MINUTES["kaggle"]) * 60)],
                                  capture_output=True, text=True, env=env, timeout=300)
            said = (push.stdout + push.stderr).strip()
            if push.returncode != 0 or re.search(r"error|invalid|unauthori[sz]ed|forbidden", said, re.I):
                raise RuntimeError(f"the notebook was not pushed: {tidy(said.splitlines()[-1] if said else str(push.returncode))}")
            started.kernel = f"{user}/{slug}"
        elif provider == "colab":
            credentials = os.path.join(folder, "credentials.json")
            with open(credentials, "w") as f:
                f.write(os.environ["COLAB_CREDENTIALS"])
            os.chmod(credentials, 0o600)
            env["GOOGLE_APPLICATION_CREDENTIALS"] = credentials
            script = bootstrap(folder, provider, run, key, mode)
            with open(started.output, "w") as out:
                started.process = subprocess.Popen([tool("colab"), "--auth", "adc", "run", "--gpu", "T4",
                                                    # Its default fails a script silent for 30 seconds;
                                                    # the set-up can be quiet for minutes.
                                                    "--timeout", str(START_MINUTES["colab"] * 60), script],
                                                   stdout=out, stderr=subprocess.STDOUT, env=env)
        else:
            raise RuntimeError("unknown provider")
    except Exception:
        started.stop()
        raise
    return started


def watch(run_id, started):
    """Until every part is made ("done"), the run's worker ends of itself with
    nothing left for it ("finished"), the run stops ("stopped", with a
    reason), or this step's time is up ("time")."""
    ended_at = None
    while True:
        if time.time() > WATCH_UNTIL:
            return "time", None
        try:
            status = app("status", runId=run_id)
        except Exception as error:  # noqa: BLE001 - the app may be briefly unreachable
            log(f"  status: {error}")
            time.sleep(POLL_SECONDS)
            continue
        run = status.get("run") or {}
        if status.get("open", 0) == 0 and status.get("working", 0) == 0:
            return "done", None
        if run.get("status") == "finished":
            return "finished", None
        if run.get("ended_at") or run.get("status") == "failed":
            return "stopped", run.get("error") or "the run ended with parts left"
        if status.get("over"):
            return "stopped", status["over"]
        reason = started.ended() if started else None
        if not reason:
            ended_at = None
        else:
            # Its worker may still report its last part: a little grace.
            ended_at = ended_at or time.time()
            if time.time() - ended_at > 3 * 60:
                return "stopped", reason
        time.sleep(POLL_SECONDS)


def write_outputs(workers):
    workers = max(0, min(14, int(workers)))
    matrix = json.dumps(list(range(1, max(1, workers) + 1)))
    path = os.environ.get("GITHUB_OUTPUT")
    if path:
        with open(path, "a") as f:
            f.write(f"workers={workers}\nmatrix={matrix}\n")
    log(f"GitHub's runners to start: {workers}.")


def kaggle_log(started):
    """The finished notebook's log, as text (Kaggle keeps it as JSON lines)."""
    out = os.path.join(started.folder, "output")
    os.makedirs(out, exist_ok=True)
    subprocess.run([tool("kaggle"), "kernels", "output", started.kernel, "-p", out], capture_output=True, text=True, env=started.env, timeout=300)
    text = []
    for name in os.listdir(out):
        if not name.endswith(".log"):
            continue
        with open(os.path.join(out, name), errors="replace") as f:
            raw = f.read()
        try:
            text += [str(entry.get("data", "")) for entry in json.loads(raw)]
        except ValueError:
            text.append(raw)
    return "".join(text)


def test(provider):
    """Tests one provider without the app and without anyone's likeness: its
    graphics card, the set-up and the models' speed on random numbers."""
    name = NAMES.get(provider, provider)
    if provider not in HAVE:
        log(f"{name}: its keys are not set as repository secrets.")
        return 1
    log(f"{name}: testing (set-up and speed, about 15 to 30 minutes).")
    begun = time.time()
    started = launch(provider, "test", "", mode="bench")
    try:
        while time.time() - begun < 75 * 60:
            reason = started.ended()
            if reason:
                break
            time.sleep(POLL_SECONDS)
        else:
            log(f"{name}: no result after 75 minutes.")
        text = kaggle_log(started) if started.kernel else ""
        if not text and os.path.exists(started.output):
            with open(started.output, errors="replace") as f:
                text = f.read()
        lines = [line for line in text.splitlines() if re.search(r"BENCH|graphics card|set up in|could not|failed|error", line, re.I)]
        for line in lines[-12:]:
            log(f"  {name}: {tidy(line)}")
        log(f"{name}: test finished in {round((time.time() - begun) / 60)} min.")
        return 0 if any("BENCH {" in line and '"cuda"' in line for line in lines) else 1
    finally:
        started.stop()


def main():
    if len(sys.argv) == 3 and sys.argv[1] == "--test":
        return test(sys.argv[2])
    fallback = int(os.environ.get("PLAN_WORKERS") or 0)
    if not APP_URL or not SECRET:
        log("APP_URL and CRON_SECRET must be set.")
        write_outputs(fallback)
        return 0
    try:
        tried = set()
        plan = app("plan", have=HAVE)
        if not plan.get("ready"):
            log("Graphics cards are not used: migration 0041 has not been run.")
        for skip in plan.get("skipped", []):
            if skip.get("provider") in HAVE:
                log(f"{NAMES.get(skip['provider'], skip['provider'])} is not tried now: {skip.get('reason')}.")
        active = plan.get("active")
        if active:
            log(f"A run on {NAMES.get(active['provider'], active['provider'])} ({active['id'][:8]}) is still going: watching it.")
            outcome, reason = watch(active["id"], None)
            if outcome == "stopped":
                app("end", runId=active["id"], ok=False, error=reason)
                log(f"  it stopped: {reason}.")
            elif outcome == "time":
                app("end", runId=active["id"], ok=True)
            tried.add(active["provider"])
            plan = app("plan", have=HAVE)
        # A provider is started only for parts nobody holds.
        while plan.get("open", 0) > 0 and time.time() < WATCH_UNTIL:
            order = [p for p in plan.get("order", []) if p not in tried]
            if not order:
                break
            provider = order[0]
            tried.add(provider)
            name = NAMES.get(provider, provider)
            try:
                start = app("start", provider=provider)
            except Exception as error:  # noqa: BLE001
                log(f"{name}: {error}")
                continue
            key, run_id = start["key"], start["runId"]
            mask(key)
            log(f"{name}: run {run_id[:8]} starting ({plan.get('open', 0)} part(s) waiting).")
            begun = time.time()
            try:
                started = launch(provider, run_id, key)
            except Exception as error:  # noqa: BLE001
                reason = str(error)[:300]
                log(f"{name}: could not start: {reason}")
                app("end", runId=run_id, ok=False, error=reason)
                plan = app("plan", have=HAVE)
                continue
            outcome, reason = "stopped", "watching it failed"
            try:
                outcome, reason = watch(run_id, started)
            finally:
                started.stop()
            minutes = round((time.time() - begun) / 60)
            if outcome in ("done", "finished"):
                app("end", runId=run_id, ok=True)
                log(f"{name}: {'every part is made' if outcome == 'done' else 'its worker finished'} ({minutes} min).")
                break
            if outcome == "time":
                # Not a failure: the run ends and GitHub's runners take its parts now.
                app("end", runId=run_id, ok=True)
                log(f"{name}: still working after {minutes} min; GitHub's runners take what is left.")
                break
            app("end", runId=run_id, ok=False, error=reason)
            log(f"{name}: stopped after {minutes} min ({reason}); its parts are offered again.")
            plan = app("plan", have=HAVE)
        status = app("status")
        write_outputs(min(14, status.get("open", 0) + status.get("looks", 0)))
    except Exception as error:  # noqa: BLE001 - GitHub's runners take everything
        log(f"Graphics cards not used: {str(error)[:300]}")
        write_outputs(fallback)
    return 0


if __name__ == "__main__":
    sys.exit(main())
