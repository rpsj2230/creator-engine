"""The presenter's lip-sync on Modal's graphics cards (a T4).

Started by the presenter workflow's graphics-card step (gpu_chain.py) with
`modal run scripts/presenter/modal_app.py`, using the repository secrets
MODAL_TOKEN_ID and MODAL_TOKEN_SECRET. The image holds the presenter's
scripts and the public models at fixed versions (setup.sh); Modal keeps it,
so later runs start in a minute or two. Nothing of the owner's is in the
image: the worker (remote_worker.py) downloads the look and the voice for
each video into a temporary folder and removes them when it ends.

The run's key reaches the function as an argument: a key for this run only,
valid for a few hours and only for the presenter's lip-sync routes.
"""
import os
import subprocess

import modal

HERE = os.path.dirname(os.path.abspath(__file__))
CODE = "/opt/presenter-code"
ROOT = "/opt/presenter"

image = (
    modal.Image.debian_slim(python_version="3.11")
    .apt_install("git", "curl", "ca-certificates", "ffmpeg")
    .add_local_dir(HERE, CODE, copy=True, ignore=["__pycache__", "*.pyc"])
    .run_commands(f"PRESENTER_DEVICE=cuda PRESENTER_ENGINE=torch bash {CODE}/setup.sh {ROOT} lipsync")
)

app = modal.App("creator-engine-presenter", image=image)


@app.function(gpu="T4", cpu=4.0, memory=16384, timeout=5 * 3600)
def work(app_url: str, key: str, run_id: str, minutes: int) -> int:
    env = dict(
        os.environ,
        APP_URL=app_url,
        PRESENTER_KEY=key,
        PRESENTER_RUN=run_id,
        PRESENTER_ROOT=ROOT,
        PRESENTER_RUN_MINUTES=str(minutes),
        PRESENTER_DEVICE="cuda",
        PRESENTER_ENGINE="torch",
    )
    return subprocess.run(["python3", f"{CODE}/remote_worker.py"], env=env).returncode


@app.function(gpu="T4", cpu=4.0, memory=16384, timeout=30 * 60)
def bench() -> str:
    """A test: the card and the models' speed, on random numbers."""
    env = dict(os.environ, PRESENTER_DEVICE="cuda", PRESENTER_ENGINE="torch", PRESENTER_BATCH="16")
    run = subprocess.run(["/opt/presenter/venv-lipsync/bin/python", f"{CODE}/presenter.py", "bench", "--root", ROOT],
                         env=env, capture_output=True, text=True)
    return (run.stdout or "").strip().splitlines()[-1] if run.stdout.strip() else f"failed: {(run.stderr or '')[-300:]}"


@app.local_entrypoint()
def main():
    if os.environ.get("PRESENTER_MODE") == "bench":
        print(f"BENCH {bench.remote()}")
        return
    code = work.remote(
        os.environ["APP_URL"],
        os.environ["PRESENTER_KEY"],
        os.environ["PRESENTER_RUN"],
        int(os.environ.get("PRESENTER_RUN_MINUTES") or 240),
    )
    print(f"Modal run finished (exit {code})")
