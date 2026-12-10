"""The presenter's lip-sync on a rented graphics card (Modal, Kaggle or Colab).

Started by the presenter workflow's graphics-card step (gpu_chain.py), after
scripts/presenter/setup.sh has set up the lip-sync with PRESENTER_DEVICE=cuda.
Takes one lip-sync part after another from the app, as the GitHub worker does
(scripts/presenter-worker.ts), until none is left or its time is up:

  - asks /api/render/presenter-claim (parts only; held for a lease),
  - downloads the voice and the look (once per video) into its own temporary
    folder, makes the part with presenter.py lipsync, uploads it to the place
    the app gave, and reports to /api/render/presenter-part-complete,
  - at the end, tells the app its run is over (/api/render/presenter-gpu), so
    any part it still held is offered again at once.

It never holds the app's secret: only a key for this run (PRESENTER_KEY),
valid for a few hours and only for these routes. The owner's files are
removed when it ends, however it ends; the log shows counts, times and the
first 8 characters of ids only.

Env: APP_URL, PRESENTER_KEY, PRESENTER_RUN (the run's id), PRESENTER_ROOT,
PRESENTER_RUN_MINUTES (no new part after this, default 240),
PRESENTER_ALLOW_CPU=1 (tests only: work without a graphics card).

Standard library only, so any Python 3.8+ can run it.
"""
import atexit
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
KEY = os.environ.get("PRESENTER_KEY", "")
RUN_ID = os.environ.get("PRESENTER_RUN", "")
ROOT = os.environ.get("PRESENTER_ROOT", "")
HERE = os.path.dirname(os.path.abspath(__file__))
PYTHON = os.path.join(ROOT, "venv-lipsync", "bin", "python")
STARTED = time.time()
NEW_WORK_UNTIL = STARTED + float(os.environ.get("PRESENTER_RUN_MINUTES") or 240) * 60
# A part on a graphics card takes a few minutes; this is far more than enough.
PART_TIMEOUT = 50 * 60
PERMANENT = re.compile(r"no face|too short|another version|do not match|not valid|size is missing|has no frames", re.I)

RUN_DIR = tempfile.mkdtemp(prefix="presenter-")
kept = {}
LAST_ERROR = ""


def log(message):
    print(message, flush=True)


def short(value):
    return str(value)[:8]


def clean_up(*_):
    shutil.rmtree(RUN_DIR, ignore_errors=True)


atexit.register(clean_up)


def on_signal(signum, _frame):
    clean_up()
    sys.exit(128 + signum)


for _sig in (signal.SIGINT, signal.SIGTERM):
    signal.signal(_sig, on_signal)


class _NoRedirect(urllib.request.HTTPRedirectHandler):
    """Redirects are followed by hand, without the key (a signed storage link
    must not receive it)."""

    def redirect_request(self, *args, **kwargs):  # noqa: D401
        return None


_opener = urllib.request.build_opener(_NoRedirect)


def request(method, url, body=None, headers=None, timeout=120, auth=True):
    """Returns (status, headers, bytes). HTTP errors are returned, not raised."""
    all_headers = dict(headers or {})
    if auth:
        all_headers["Authorization"] = f"Bearer {KEY}"
    all_headers.setdefault("User-Agent", "creator-engine-presenter-gpu")
    req = urllib.request.Request(url, data=body, method=method, headers=all_headers)
    try:
        with _opener.open(req, timeout=timeout) as res:
            return res.status, res.headers, res.read()
    except urllib.error.HTTPError as error:
        return error.code, error.headers, error.read()


def api(path, payload):
    status, _, data = request("POST", f"{APP_URL}{path}", json.dumps(payload).encode(), {"Content-Type": "application/json"})
    try:
        parsed = json.loads(data.decode() or "{}")
    except ValueError:
        parsed = {}
    if status >= 400:
        raise RuntimeError(f"{path} failed: HTTP {status} {str(parsed.get('error', ''))[:200]}")
    return parsed


class BudgetRefusal(Exception):
    """The storage keeps today's downloads for the posts due: the part waits."""


def fetch_asset(asset_id, dest):
    url = f"{APP_URL}/api/render/asset/{asset_id}?for=background"
    status, headers, data = request("GET", url)
    location = headers.get("Location") if headers else None
    if 300 <= status < 400 and location:
        # Straight from the storage, streamed to the file, without the key.
        req = urllib.request.Request(location, headers={"User-Agent": "creator-engine-presenter-gpu"})
        try:
            with urllib.request.urlopen(req, timeout=600) as res, open(dest, "wb") as out:
                shutil.copyfileobj(res, out, 1 << 20)
            return
        except urllib.error.HTTPError as error:
            status, data = error.code, error.read()
    elif 200 <= status < 300:
        with open(dest, "wb") as out:
            out.write(data)
        return
    text = (data or b"").decode("utf8", "replace")
    try:
        text = str(json.loads(text).get("error") or text)
    except (ValueError, AttributeError):
        pass
    said = re.sub(r"\s+", " ", re.sub(r"<[^>]+>", " ", text)).strip()[:300]
    if status == 503 and re.search(r"download budget", said, re.I):
        raise BudgetRefusal(said)
    raise RuntimeError(f"asset {short(asset_id)}: HTTP {status} {said}".strip())


def kept_asset(asset_id, ext):
    path = kept.get(asset_id)
    if path and os.path.exists(path):
        return path
    path = os.path.join(RUN_DIR, f"{re.sub(r'[^0-9A-Za-z-]', '', asset_id)}.{ext}")
    fetch_asset(asset_id, path)
    kept[asset_id] = path
    return path


def put_with_retry(target, path, tries=3):
    with open(path, "rb") as f:
        body = f.read()
    last = None
    for attempt in range(1, tries + 1):
        try:
            status, _, data = request(target.get("method", "PUT"), target["url"], body, target.get("headers") or {}, timeout=300, auth=False)
            if 200 <= status < 300:
                return {"storage_path": target["storage_path"], "storage_target_id": target.get("storage_target_id"), "size": len(body)}
            last = RuntimeError(f"upload failed: HTTP {status} {data[:200].decode('utf8', 'replace')}")
            if status < 500:
                break
        except OSError as error:
            last = error
        if attempt < tries:
            time.sleep(attempt * 5)
    raise last or RuntimeError("upload failed")


def run_presenter(args, folder, what):
    log_path = os.path.join(folder, "presenter.log")
    env = dict(os.environ, PRESENTER_DEVICE="cuda", PRESENTER_ENGINE="torch")
    env.setdefault("PRESENTER_BATCH", "16")
    with open(log_path, "w") as log_file:
        try:
            run = subprocess.run([PYTHON, os.path.join(HERE, "presenter.py"), *args], stdout=subprocess.PIPE, stderr=log_file,
                                 text=True, timeout=PART_TIMEOUT, env=env)
        except subprocess.TimeoutExpired:
            raise RuntimeError("it ran out of time") from None
    with open(log_path) as f:
        lines = [line for line in f.read().splitlines() if line and not re.search(r"Warning|warnings\.warn|^\s+return |^\s+warn\(", line)]
    for line in lines[-5:]:
        log(f"  {what}: {line[:200]}")
    if run.returncode != 0:
        reason = (lines[-1] if lines else f"it exited {run.returncode}").replace("presenter: ", "")
        raise RuntimeError(reason[:300])
    last = (run.stdout or "").strip().splitlines()[-1:] or [""]
    try:
        return json.loads(last[0])
    except ValueError:
        raise RuntimeError(f"{what} gave no result") from None


def run_part(job):
    global LAST_ERROR
    folder = tempfile.mkdtemp(prefix="part-", dir=RUN_DIR)
    what = f"part {job['part']} of {short(job['lipsyncId'])}"

    def report(**body):
        try:
            api("/api/render/presenter-part-complete", {"lipsyncId": job["lipsyncId"], "part": job["part"], **body})
        except Exception as error:  # noqa: BLE001 - the lease hands the part on anyway
            log(f"presenter-part-complete failed: {str(error)[:200]}")

    try:
        voice = kept_asset(job["voiceAssetId"], "audio")
        hd = kept_asset(job["hdAssetId"], "mp4")
        data = kept_asset(job["dataAssetId"], "npz")
        out = os.path.join(folder, "part.mp4")
        started = time.time()
        args = ["lipsync", "--root", ROOT, "--hd", hd, "--data", data, "--voice", voice, "--out", out,
                "--start", str(job["start"]), "--end", str(job["end"]), "--fps", str(job["fps"]), "--kind", job["kind"],
                "--seconds", f"{float(job['seconds']):.3f}"]
        if job["kind"] == "circle":
            args += ["--circle-size", str(job["circleSize"])]
        if job.get("last"):
            args.append("--until-voice")
        result = run_presenter(args, folder, what)
        file = put_with_retry(job["output"], out)
        took = round((time.time() - started) / 60, 1)
        report(ok=True, file=file, frames=result.get("frames"), minutes=took)
        log(f"{what} made: {result.get('frames', '?')} {job['kind']} frames at {job['fps']} a second in {took} min "
            f"({result.get('engine', '?')})")
        return "done"
    except BudgetRefusal as error:
        log(f"{what} waits: {error}")
        report(ok=False, wait=True, error=str(error))
        return "budget"
    except Exception as error:  # noqa: BLE001 - reported; see below
        message = str(error) or "the part could not be made"
        log(f"{what} failed: {message}")
        if PERMANENT.search(message):
            # A problem with the look or the plan: it would fail anywhere.
            report(ok=False, error=message, retry=False)
            return "failed"
        # Most likely this machine (memory, driver): the part goes back
        # without using a try, and the run ends so another takes over.
        report(ok=False, wait=True, error=message)
        LAST_ERROR = message
        return "machine"
    finally:
        shutil.rmtree(folder, ignore_errors=True)


def graphics_card():
    """The card's name, or None when PyTorch cannot see one."""
    probe = "import torch, sys; print(torch.cuda.get_device_name(0) if torch.cuda.is_available() else '')"
    run = subprocess.run([PYTHON, "-c", probe], capture_output=True, text=True, timeout=300)
    name = (run.stdout or "").strip().splitlines()[-1:] or [""]
    return name[0] or None


def end_run(ok, error=None):
    try:
        api("/api/render/presenter-gpu", {"action": "end", "runId": RUN_ID, "ok": ok, "error": error})
    except Exception as failure:  # noqa: BLE001 - the workflow ends it too
        log(f"could not end the run: {str(failure)[:200]}")


def main():
    if not APP_URL or not KEY or not RUN_ID:
        log("APP_URL, PRESENTER_KEY and PRESENTER_RUN must be set.")
        return 1
    if not os.path.exists(os.path.join(ROOT, ".ready-lipsync")):
        end_run(False, "the lip-sync was not set up")
        log("The presenter is not set up (scripts/presenter/setup.sh lipsync did not finish).")
        return 1
    card = graphics_card()
    if not card and os.environ.get("PRESENTER_ALLOW_CPU") != "1":
        end_run(False, "no graphics card was given")
        log("No graphics card is available here; GitHub's runners take the work.")
        return 1
    log(f"graphics card: {card or 'none (CPU, test)'}")
    made = failed = 0
    while time.time() < NEW_WORK_UNTIL:
        try:
            reply = api("/api/render/presenter-claim?looks=0", {})
        except Exception as error:  # noqa: BLE001
            log(str(error)[:300])
            break
        job = reply.get("partJob")
        if reply.get("stop") or not job:
            if reply.get("error"):
                log(f"presenter-claim reported: {str(reply['error'])[:200]}")
            break
        outcome = run_part(job)
        if outcome == "done":
            made += 1
        elif outcome == "failed":
            failed += 1
        elif outcome == "machine":
            end_run(False, f"a part failed on this graphics card: {LAST_ERROR}"[:300])
            log("The run ends so the next provider or GitHub's runners take over.")
            return 1
        else:
            break
    end_run(True)
    log(f"presenter run finished: {made} part(s) made{f', {failed} failed' if failed else ''}, "
        f"in {round((time.time() - STARTED) / 60)} min.")
    return 0


if __name__ == "__main__":
    try:
        code = main()
    finally:
        clean_up()
    sys.exit(code)
