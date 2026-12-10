"""Starts the presenter's lip-sync on a Kaggle or Colab machine.

gpu_chain.py (the presenter workflow's graphics-card step) fills in CONFIG
and sends this file to the provider: as a private Kaggle notebook (script), or
to a fresh Colab machine (`colab run --gpu T4`). Here it:

  1. fetches the presenter's scripts from the public repository, at the
     workflow's own commit (scripts/presenter only, nothing else);
  2. sets up the lip-sync for the graphics card (setup.sh, about 10 minutes:
     public models at fixed versions, checked by checksum);
  3. runs remote_worker.py, which takes the lip-sync parts from the app
     (or, for a test, times the models on random numbers: mode "bench");
  4. removes everything it made, however it ends.

Nothing is written to Kaggle's output folder (/kaggle/working): all of it is in
a temporary folder. CONFIG holds a key for this run only, valid for a few
hours and only for the presenter's lip-sync routes, never the app's secret.
"""
import json
import os
import shutil
import signal
import subprocess
import sys
import tarfile
import tempfile
import threading
import time
import urllib.request

CONFIG = {}  # filled in by gpu_chain.py

SETUP_MINUTES = 40
# A notebook's own settings, left out of the set-up's and the worker's
# environment: Colab points matplotlib at its inline backend (MPLBACKEND),
# which the lip-sync's own Python does not have, and adds its own packages.
NOTEBOOK_ONLY = ("MPLBACKEND", "PYTHONPATH", "PYTHONHOME", "PYTHONSTARTUP")


def job_env(**extra):
    """The environment for the set-up and the worker: the machine's, without
    the notebook's own settings, with matplotlib drawing off screen."""
    env = {name: value for name, value in os.environ.items() if name not in NOTEBOOK_ONLY}
    env.update(MPLBACKEND="Agg", **extra)
    return env


def log(message):
    print(message, flush=True)


def end_run(error):
    """Tells the app this run cannot work, so the next provider is tried now."""
    body = json.dumps({"action": "end", "runId": CONFIG.get("run"), "ok": False, "error": error[:300]}).encode()
    req = urllib.request.Request(f"{CONFIG.get('app', '')}/api/render/presenter-gpu", data=body, method="POST", headers={
        "Authorization": f"Bearer {CONFIG.get('key', '')}",
        "Content-Type": "application/json",
        "User-Agent": "creator-engine-presenter-gpu",
    })
    try:
        urllib.request.urlopen(req, timeout=60).read()
    except Exception as failure:  # noqa: BLE001 - the workflow ends it too
        log(f"could not end the run: {str(failure)[:200]}")


def relay(command, env, timeout):
    """Runs a command and prints its output line by line. On Colab the script
    runs in a notebook kernel, where a child process's own output is not
    shown: Colab's tool would see silence and stop the run. Returns the exit
    code; raises TimeoutError when the command ran out of time."""
    # Its own process group, so a time-out stops its children too (they would
    # otherwise keep the output open).
    process = subprocess.Popen(command, env=env, stdout=subprocess.PIPE, stderr=subprocess.STDOUT,
                               text=True, errors="replace", bufsize=1, start_new_session=True)
    timed_out = threading.Event()

    def stop():
        timed_out.set()
        try:
            os.killpg(process.pid, signal.SIGKILL)
        except OSError:
            process.kill()

    timer = threading.Timer(timeout, stop)
    timer.start()
    try:
        for line in process.stdout:
            print(line.rstrip("\n")[:500], flush=True)
        code = process.wait()
    finally:
        timer.cancel()
    if timed_out.is_set():
        raise TimeoutError
    return code


def fetch_scripts(dest):
    """scripts/presenter from the repository at the given commit."""
    url = f"https://codeload.github.com/{CONFIG['repo']}/tar.gz/{CONFIG['sha']}"
    archive = os.path.join(dest, "code.tar.gz")
    with urllib.request.urlopen(urllib.request.Request(url, headers={"User-Agent": "creator-engine-presenter-gpu"}), timeout=300) as res, \
            open(archive, "wb") as out:
        shutil.copyfileobj(res, out, 1 << 20)
    target = os.path.join(dest, "presenter")
    os.makedirs(target)
    with tarfile.open(archive) as tar:
        for member in tar.getmembers():
            parts = member.name.split("/")
            # <repo>-<sha>/scripts/presenter/<file>: plain files only, no links or paths outside.
            if len(parts) != 4 or parts[1:3] != ["scripts", "presenter"] or not member.isfile():
                continue
            name = parts[3]
            if not name or name.startswith(".") or "/" in name or "\\" in name:
                continue
            source = tar.extractfile(member)
            if source is None:
                continue
            with open(os.path.join(target, name), "wb") as out:
                shutil.copyfileobj(source, out)
    os.remove(archive)
    if not os.path.exists(os.path.join(target, "setup.sh")):
        raise RuntimeError("the presenter's scripts were not found at this commit")
    return target


def ensure_ffmpeg():
    if shutil.which("ffmpeg") and shutil.which("ffprobe"):
        return
    log("installing FFmpeg")
    sudo = [] if os.geteuid() == 0 else ["sudo"]
    env = dict(os.environ, DEBIAN_FRONTEND="noninteractive")
    subprocess.run([*sudo, "apt-get", "update", "-qq"], check=True, env=env, timeout=600)
    subprocess.run([*sudo, "apt-get", "install", "-y", "-qq", "ffmpeg"], check=True, env=env, timeout=900)


def bench(code, root, env):
    """A test of this provider: its graphics card and the models' speed."""
    cards = subprocess.run(["nvidia-smi", "-L"], capture_output=True, text=True) if shutil.which("nvidia-smi") else None
    log(f"graphics cards: {(cards.stdout.strip() if cards else '') or 'none found'}")
    python = os.path.join(root, "venv-lipsync", "bin", "python")
    run = subprocess.run([python, os.path.join(code, "presenter.py"), "bench", "--root", root], env=dict(env, PRESENTER_BATCH="16"),
                         capture_output=True, text=True, timeout=30 * 60)
    for line in (run.stderr or "").splitlines()[-5:]:
        log(f"  {line[:200]}")
    result = (run.stdout or "").strip().splitlines()[-1:] or ["{}"]
    log(f"BENCH {result[0]}")
    return run.returncode


def main():
    testing = CONFIG.get("mode") == "bench"
    if not testing and (not CONFIG.get("app") or not CONFIG.get("key") or not CONFIG.get("run")):
        log("This file is started by the presenter workflow, which fills in its settings.")
        return 1
    base = tempfile.mkdtemp(prefix="presenter-gpu-")
    try:
        code = fetch_scripts(base)
        ensure_ffmpeg()
        root = os.path.join(base, "root")
        env = job_env(PRESENTER_DEVICE="cuda", PRESENTER_ENGINE="torch")
        log("setting up the lip-sync for the graphics card")
        began = time.time()
        try:
            status = relay(["bash", os.path.join(code, "setup.sh"), root, "lipsync"], env, SETUP_MINUTES * 60)
        except TimeoutError:
            raise RuntimeError(f"the set-up took more than {SETUP_MINUTES} minutes") from None
        if status != 0:
            raise RuntimeError(f"the set-up failed (exit {status})")
        log(f"set up in {round((time.time() - began) / 60, 1)} min")
        if testing:
            return bench(code, root, env)
        env.update({
            "APP_URL": CONFIG["app"],
            "PRESENTER_KEY": CONFIG["key"],
            "PRESENTER_RUN": CONFIG["run"],
            "PRESENTER_ROOT": root,
            "PRESENTER_RUN_MINUTES": str(CONFIG.get("minutes", 240)),
        })
        # The worker stops taking parts after its minutes; this is only a ceiling.
        return relay([sys.executable, os.path.join(code, "remote_worker.py")], env,
                     (int(CONFIG.get("minutes", 240)) + 60) * 60)
    except Exception as error:  # noqa: BLE001 - reported, so the next provider takes over
        log(f"the graphics card could not be used: {error}")
        if not testing:
            end_run(f"{CONFIG.get('provider', 'provider')}: {error}")
        return 1
    finally:
        shutil.rmtree(base, ignore_errors=True)


if __name__ == "__main__":
    sys.exit(main())
