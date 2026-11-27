#!/usr/bin/env python3
"""Writes posts with an open model on the GitHub worker: no key, no limit.

It asks the app for the English posts due within a week that still have no
words (the app decides which; see /api/batch/briefs), writes each one with an
open model run on the worker's own processor (llama.cpp), and sends the words
back to the app (/api/batch/import), where they are checked by the rules and
wait for the owner's approval like any other post.

Only post codes and outcomes are printed: the repository's run logs are
public, so no brief, guide or written text ever appears in them.

Environment: APP_URL, CRON_SECRET (repository secrets), MODEL_REPO,
MODEL_FILE (the open model, from Hugging Face), LIMIT, DAYS, FORCE,
BUDGET_MINUTES, MODEL_DIR, HF_TOKEN (optional).
"""

import json
import os
import sys
import time
import urllib.error
import urllib.request

APP_URL = os.environ.get("APP_URL", "").rstrip("/")
CRON_SECRET = os.environ.get("CRON_SECRET", "")
MODEL_REPO = os.environ.get("MODEL_REPO", "bartowski/Qwen2.5-7B-Instruct-GGUF")
MODEL_FILE = os.environ.get("MODEL_FILE", "Qwen2.5-7B-Instruct-Q4_K_M.gguf")
LIMIT = max(1, min(30, int(os.environ.get("LIMIT", "8") or 8)))
DAYS = max(1, min(31, int(os.environ.get("DAYS", "7") or 7)))
FORCE = os.environ.get("FORCE", "false").lower() in ("1", "true", "yes")
BUDGET_MINUTES = int(os.environ.get("BUDGET_MINUTES", "270") or 270)
MODEL_DIR = os.environ.get("MODEL_DIR", os.path.expanduser("~/.cache/local-model"))


def api(method, path, body=None, timeout=180):
    data = None if body is None else json.dumps(body).encode("utf-8")
    req = urllib.request.Request(
        f"{APP_URL}{path}",
        data=data,
        method=method,
        headers={
            "Authorization": f"Bearer {CRON_SECRET}",
            "Content-Type": "application/json",
            "User-Agent": "creator-engine-github",
        },
    )
    with urllib.request.urlopen(req, timeout=timeout) as resp:
        return json.loads(resp.read().decode("utf-8"))


def reply_object(text):
    """The JSON object in the model's reply (it is asked for JSON only)."""
    text = (text or "").strip()
    try:
        value = json.loads(text)
    except json.JSONDecodeError:
        start, end = text.find("{"), text.rfind("}")
        if start < 0 or end <= start:
            return None
        try:
            value = json.loads(text[start : end + 1])
        except json.JSONDecodeError:
            return None
    if isinstance(value, list) and value and isinstance(value[0], dict):
        value = value[0]
    return value if isinstance(value, dict) and isinstance(value.get("script"), str) else None


def main():
    if not APP_URL or not CRON_SECRET:
        print("APP_URL and CRON_SECRET must be set (repository secrets).")
        return 1
    query = f"/api/batch/briefs?limit={LIMIT}&days={DAYS}" + ("&force=1" if FORCE else "")
    try:
        data = api("GET", query)
    except (urllib.error.URLError, TimeoutError, ValueError) as error:
        print(f"Could not ask the app for posts: {error}")
        return 1
    posts = data.get("posts") or []
    if not posts:
        print(f"Nothing to write. {data.get('reason', '')}".strip())
        return 0
    print(f"{len(posts)} post(s) to write with {MODEL_FILE}.")

    from huggingface_hub import hf_hub_download
    from llama_cpp import Llama

    os.makedirs(MODEL_DIR, exist_ok=True)
    path = hf_hub_download(MODEL_REPO, MODEL_FILE, local_dir=MODEL_DIR)
    started = time.time()
    llm = Llama(model_path=path, n_ctx=8192, n_threads=os.cpu_count() or 4, verbose=False)
    print(f"Model loaded in {time.time() - started:.0f} s.")

    guide = data.get("guide", "")
    deadline = time.time() + BUDGET_MINUTES * 60
    written = failed = 0
    for post in posts:
        if time.time() > deadline - 8 * 60:
            print("Stopping: the run's time is nearly used; the rest are written next time.")
            break
        code = post["code"]
        t0 = time.time()
        try:
            out = llm.create_chat_completion(
                messages=[{"role": "system", "content": guide}, {"role": "user", "content": post["prompt"]}],
                temperature=0.6,
                max_tokens=1400 if post.get("format") == "text" else 900,
                response_format={"type": "json_object"},
            )
            obj = reply_object(out["choices"][0]["message"]["content"])
        except Exception as error:  # a failed post must not stop the others
            print(f"{code}: the model failed ({type(error).__name__}).")
            failed += 1
            continue
        if not obj:
            print(f"{code}: the reply was not usable ({time.time() - t0:.0f} s).")
            failed += 1
            continue
        obj["id"] = code
        try:
            result = api("POST", "/api/batch/import", {"answers": json.dumps([obj], ensure_ascii=False)})
        except (urllib.error.URLError, TimeoutError, ValueError) as error:
            print(f"{code}: written, but the app could not be reached ({error}).")
            failed += 1
            continue
        saved = result.get("written") or []
        if saved:
            written += 1
            print(f"{code}: saved, rules score {saved[0].get('score')}, {saved[0].get('status')} ({time.time() - t0:.0f} s).")
        else:
            print(f"{code}: not saved ({', '.join(result.get('skipped') or ['no reason'])}).")
    print(f"Done: {written} written, {failed} failed, {time.time() - started:.0f} s in all.")
    return 0


if __name__ == "__main__":
    sys.exit(main())
