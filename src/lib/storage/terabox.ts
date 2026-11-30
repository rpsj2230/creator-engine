import "server-only";
import { createHash } from "node:crypto";
import {
  ARCHIVE_FOLDER,
  TERABOX_APP_ID,
  TERABOX_BASE,
  TERABOX_UA,
  TeraboxError,
  chunkRanges,
  classifyErrno,
  extractJsToken,
  teraboxSign,
  uploadHostCandidates,
} from "./terabox-core";

// The app's connection to the owner's TeraBox account, used only to keep
// published videos. It speaks to the same addresses TeraBox's own website and
// desktop app use, with the owner's login cookie. Every failure is a
// TeraboxError that says what kind it is (login, changed, network, …).

type Json = Record<string, unknown>;
type CallOpts = { method?: "GET" | "POST"; query?: Record<string, string>; form?: Record<string, string>; body?: FormData; where: string; retried?: boolean };

const md5 = (bytes: Uint8Array) => createHash("md5").update(bytes).digest("hex");
const errMessage = (error: unknown) => (error instanceof Error ? error.message : String(error));

// Play links are reused for a few minutes, so seeking in a video does not ask
// TeraBox for a new link on every jump.
const linkCache = new Map<string, { url: string; headers: Record<string, string>; until: number }>();

export class TeraboxClient {
  private base = TERABOX_BASE;
  private jsToken = "";

  constructor(private cookie: string) {}

  private headers(): Record<string, string> {
    return { Cookie: this.cookie, Accept: "application/json, text/plain, */*", Referer: `${this.base}/`, "User-Agent": TERABOX_UA, "X-Requested-With": "XMLHttpRequest" };
  }

  private async call(path: string, opts: CallOpts): Promise<Json> {
    const url = new URL(path.startsWith("https://") ? path : this.base + path);
    const query = { app_id: TERABOX_APP_ID, web: "1", channel: "dubox", clienttype: "0", jsToken: this.jsToken, ...(opts.query ?? {}) };
    for (const [k, v] of Object.entries(query)) url.searchParams.set(k, v);
    const headers = this.headers();
    let body: BodyInit | undefined = opts.body;
    if (opts.form) {
      body = new URLSearchParams(opts.form).toString();
      headers["Content-Type"] = "application/x-www-form-urlencoded";
    }
    let res: Response;
    try {
      res = await fetch(url, { method: opts.method ?? "GET", headers, body, signal: AbortSignal.timeout(90_000) });
    } catch (error) {
      throw new TeraboxError("network", `TeraBox could not be reached (${opts.where}): ${errMessage(error)}`);
    }
    if (res.status === 429 || res.status >= 500) throw new TeraboxError("network", `TeraBox is busy (${opts.where}, HTTP ${res.status}).`);
    const text = await res.text();
    let json: Json;
    try {
      json = JSON.parse(text) as Json;
    } catch {
      throw new TeraboxError("changed", `TeraBox answered ${opts.where} with something other than data (HTTP ${res.status}).`);
    }
    const errno = Number(json.errno ?? json.error_code ?? 0);
    // The page token is stale: read a new one and try once more.
    if ((errno === 4000023 || errno === 450016) && !opts.retried) {
      await this.refreshJsToken();
      return this.call(path, { ...opts, retried: true });
    }
    // The account lives on a regional address: move there and try once more.
    const prefix = res.headers.get("url-domain-prefix");
    if (errno === -6 && prefix && !opts.retried && /^[a-z0-9-]{1,20}$/i.test(prefix)) {
      this.base = `https://${prefix}.terabox.com`;
      return this.call(path, { ...opts, retried: true });
    }
    if (errno !== 0) throw classifyErrno(errno, opts.where, String(json.errmsg ?? json.error_msg ?? json.show_msg ?? ""));
    return json;
  }

  private async refreshJsToken(): Promise<void> {
    // The home page carries it for a signed-in user (as TeraBox's open-source
    // clients read it); the file page is the second place to look.
    for (const page of ["/", "/main?category=all"]) {
      let html = "";
      let landed = "";
      try {
        const res = await fetch(`${this.base}${page}`, { headers: { Cookie: this.cookie, "User-Agent": TERABOX_UA, Accept: "text/html", Referer: `${this.base}/` }, signal: AbortSignal.timeout(60_000) });
        html = await res.text();
        landed = res.url;
      } catch (error) {
        throw new TeraboxError("network", `TeraBox's page could not be read: ${errMessage(error)}`);
      }
      if (landed && new URL(landed).pathname.startsWith("/login")) throw new TeraboxError("login", "TeraBox sent the app to its sign-in page.");
      const token = extractJsToken(html);
      if (token) {
        this.jsToken = token;
        return;
      }
    }
    throw new TeraboxError("changed", "TeraBox's page no longer carries the token the app needs.");
  }

  // The login works: TeraBox answers as the signed-in owner.
  async checkLogin(): Promise<void> {
    await this.call("/api/check/login", { where: "login check" });
  }

  async quota(): Promise<{ total: number; used: number } | null> {
    try {
      const q = await this.call("/api/quota", { query: { checkexpire: "1", checkfree: "1" }, where: "quota" });
      const total = Number(q.total ?? 0);
      return total > 0 ? { total, used: Number(q.used ?? 0) } : null;
    } catch (error) {
      if (error instanceof TeraboxError && error.kind === "login") throw error;
      return null;
    }
  }

  // The upload servers to try, best first (see uploadHostCandidates).
  private async uploadHosts(): Promise<string[]> {
    const ask = async (url: string, withLogin: boolean): Promise<string | null> => {
      try {
        const res = await fetch(url, { headers: withLogin ? this.headers() : { "User-Agent": TERABOX_UA }, signal: AbortSignal.timeout(20_000) });
        const json = (await res.json()) as { host?: string };
        return typeof json.host === "string" ? json.host : null;
      } catch {
        return null;
      }
    };
    const named = await Promise.all([ask(`${this.base}/rest/2.0/pcs/file?method=locateupload`, true), ask("https://jp-data.terabox.com/rest/2.0/pcs/file?method=locateupload", false)]);
    return uploadHostCandidates(named, this.base);
  }

  // Uploads a file in 4 MB parts, each checked against TeraBox's own MD5, then
  // joins them. Returns where it was saved and its TeraBox id.
  async upload(path: string, bytes: Uint8Array, deadline: number): Promise<{ path: string; fsId: string | null; size: number }> {
    if (this.jsToken === "") await this.refreshJsToken();
    const dir = path.slice(0, path.lastIndexOf("/")) || "/";
    const name = path.slice(path.lastIndexOf("/") + 1);
    const now = String(Math.floor(Date.now() / 1000));
    const parts = chunkRanges(bytes.length);
    const sums = parts.map((r) => md5(bytes.subarray(r.start, r.end)));
    const pre = await this.call("/api/precreate", {
      method: "POST",
      form: { path, autoinit: "1", target_path: dir, block_list: JSON.stringify(sums), local_mtime: now, file_limit_switch_v34: "true" },
      where: "upload start",
    });
    const uploadId = String(pre.uploadid ?? "");
    if (Number(pre.return_type) !== 2) {
      if (!uploadId) throw new TeraboxError("changed", "TeraBox did not start the upload (no upload id).");
      // The path goes in once (the address encodes it); "uploadsign" as
      // TeraBox's own clients send it. A server that refuses the first part
      // is left for the next one TeraBox names.
      const hosts = await this.uploadHosts();
      const sendPart = async (host: string, i: number): Promise<void> => {
        const piece = bytes.subarray(parts[i].start, parts[i].end);
        const form = new FormData();
        form.append("file", new Blob([new Uint8Array(piece)]), "blob");
        const res = await this.call(`https://${host}/rest/2.0/pcs/superfile2`, {
          method: "POST",
          query: { method: "upload", path, uploadid: uploadId, uploadsign: "0", partseq: String(i) },
          body: form,
          where: `upload part ${i + 1} of ${parts.length} (${host})`,
        });
        if (String(res.md5 ?? "") !== sums[i]) throw new TeraboxError("changed", `TeraBox received part ${i + 1} differently (MD5 mismatch).`);
      };
      let host = "";
      let firstError: unknown = null;
      for (const candidate of hosts) {
        try {
          await sendPart(candidate, 0);
          host = candidate;
          break;
        } catch (error) {
          if (error instanceof TeraboxError && error.kind === "login") throw error;
          firstError ??= error;
        }
      }
      if (!host) throw firstError ?? new TeraboxError("changed", "No TeraBox upload server took the file.");
      for (let i = 1; i < parts.length; i++) {
        if (Date.now() > deadline) throw new TeraboxError("network", "The upload ran out of time; it is tried again on the next pass.");
        let lastError: unknown;
        for (let attempt = 0; attempt < 3; attempt++) {
          try {
            await sendPart(host, i);
            lastError = null;
            break;
          } catch (error) {
            lastError = error;
            if (error instanceof TeraboxError && error.kind === "login") throw error;
          }
        }
        if (lastError) throw lastError;
      }
    }
    const created = await this.call("/api/create", {
      method: "POST",
      query: { isdir: "0", rtype: "1" },
      form: { path, size: String(bytes.length), uploadid: uploadId, target_path: dir, block_list: JSON.stringify(sums), local_mtime: now },
      where: "upload finish",
    });
    const savedPath = typeof created.path === "string" && created.path ? created.path : path;
    const fsId = created.fs_id != null ? String(created.fs_id) : null;
    return { path: savedPath, fsId, size: bytes.length };
  }

  // A file's TeraBox id and size, or null when it is not there.
  async meta(path: string): Promise<{ fsId: string; size: number; path: string } | null> {
    const res = await this.call("/api/filemetas", { query: { target: JSON.stringify([path]) }, where: "file check" });
    const info = Array.isArray(res.info) ? (res.info as Json[]) : [];
    const first = info[0];
    if (!first || first.fs_id == null) return null;
    return { fsId: String(first.fs_id), size: Number(first.size ?? 0), path: String(first.path ?? path) };
  }

  async list(dir: string): Promise<{ path: string; size: number; isdir: boolean }[]> {
    const res = await this.call("/api/list", { query: { dir, num: "100", page: "1", order: "time", desc: "1" }, where: "list" });
    return (Array.isArray(res.list) ? (res.list as Json[]) : []).map((f) => ({ path: String(f.path ?? ""), size: Number(f.size ?? 0), isdir: Number(f.isdir ?? 0) === 1 }));
  }

  async ensureFolder(dir = ARCHIVE_FOLDER): Promise<void> {
    try {
      await this.call("/api/create", { method: "POST", form: { path: dir, isdir: "1", block_list: "[]" }, where: "folder" });
    } catch (error) {
      // An existing folder answers with an error; anything but a login problem is fine here.
      if (error instanceof TeraboxError && error.kind === "login") throw error;
    }
  }

  async remove(paths: string[]): Promise<void> {
    await this.call("/api/filemanager", { method: "POST", query: { onnest: "fail", opera: "delete" }, form: { async: "0", filelist: JSON.stringify(paths), ondup: "newcopy" }, where: "delete" });
  }

  // A link the server can read the file from, with the headers it needs.
  async playLink(fsId: string | null, path: string): Promise<{ url: string; headers: Record<string, string> }> {
    const key = `${fsId ?? ""}:${path}`;
    const cached = linkCache.get(key);
    if (cached && cached.until > Date.now()) return cached;
    if (this.jsToken === "") await this.refreshJsToken();
    let id = fsId;
    if (!id) id = (await this.meta(path))?.fsId ?? null;
    if (!id) throw new TeraboxError("changed", "The archived file is not in TeraBox any more (it may have been deleted there).");
    let link: { url: string; headers: Record<string, string> } | null = null;
    try {
      const home = await this.call("/api/home/info", { where: "download sign" });
      const data = (home.data ?? {}) as { sign1?: string; sign3?: string };
      if (!data.sign1 || !data.sign3) throw new TeraboxError("changed", "TeraBox no longer gives the download signature.");
      const res = await this.call("/api/download", {
        query: { type: "dlink", fidlist: `[${id}]`, sign: teraboxSign(data.sign3, data.sign1), vip: "2", timestamp: String(Math.floor(Date.now() / 1000)) },
        where: "download link",
      });
      const dlink = Array.isArray(res.dlink) ? String((res.dlink as Json[])[0]?.dlink ?? "") : "";
      if (!dlink) throw new TeraboxError("changed", "TeraBox gave no download link.");
      const hop = await fetch(dlink, { headers: { Cookie: this.cookie, "User-Agent": TERABOX_UA }, redirect: "manual", signal: AbortSignal.timeout(30_000) });
      const location = hop.headers.get("location");
      link = location ? { url: location, headers: { "User-Agent": TERABOX_UA } } : { url: dlink, headers: { Cookie: this.cookie, "User-Agent": TERABOX_UA } };
    } catch (error) {
      if (error instanceof TeraboxError && error.kind === "login") throw error;
      // The other way TeraBox's apps fetch a file.
      const res = await this.call("/api/filemetas", { query: { target: JSON.stringify([path]), dlink: "1", origin: "dlna" }, where: "download link (second way)" });
      const info = Array.isArray(res.info) ? (res.info as Json[]) : [];
      const dlink = String(info[0]?.dlink ?? "");
      if (!dlink) throw error instanceof TeraboxError ? error : new TeraboxError("changed", "TeraBox gave no download link.");
      link = { url: dlink, headers: { Cookie: this.cookie, "User-Agent": TERABOX_UA } };
    }
    linkCache.set(key, { ...link, until: Date.now() + 8 * 60_000 });
    return link;
  }

  // Reads an archived file the way the app's video player does (the same
  // link, the same headers, an optional byte range): /api/media streams this
  // response, and the checks after a move and once a day use it too.
  async fetchArchived(fsId: string | null, path: string, range?: string): Promise<Response> {
    const link = await this.playLink(fsId, path);
    let res: Response;
    try {
      res = await fetch(link.url, { headers: { ...link.headers, ...(range ? { Range: range } : {}) }, signal: AbortSignal.timeout(120_000) });
    } catch (error) {
      linkCache.delete(`${fsId ?? ""}:${path}`);
      throw new TeraboxError("network", `The archived video could not be read from TeraBox: ${errMessage(error)}`);
    }
    if (!res.ok && res.status !== 206) {
      linkCache.delete(`${fsId ?? ""}:${path}`);
      throw new TeraboxError(res.status === 403 || res.status === 404 ? "changed" : "network", `TeraBox refused to play the video (HTTP ${res.status}).`);
    }
    return res;
  }

  // Plays the start and the end of an archived video and compares them with
  // the original bytes (after a move), or checks the size TeraBox reports
  // (the daily check). Throws when it would not play in the app.
  async verifyPlayback(fsId: string | null, path: string, expect: { size: number; head?: Uint8Array; tail?: Uint8Array }): Promise<void> {
    const piece = 64 * 1024;
    const headEnd = Math.min(piece, expect.size) - 1;
    const head = await this.fetchArchived(fsId, path, `bytes=0-${headEnd}`);
    const headBytes = new Uint8Array(await head.arrayBuffer());
    const total = Number((head.headers.get("content-range") ?? "").split("/")[1] ?? (head.status === 200 ? headBytes.length : NaN));
    if (Number.isFinite(total) && total !== expect.size) throw new TeraboxError("changed", `TeraBox plays ${total} bytes of the video instead of ${expect.size}.`);
    const same = (a: Uint8Array, b: Uint8Array) => a.length === b.length && a.every((v, i) => v === b[i]);
    if (expect.head && !same(headBytes.subarray(0, expect.head.length), expect.head)) throw new TeraboxError("changed", "The start of the video played from TeraBox differs from the original.");
    if (expect.tail && expect.size > piece) {
      const tail = await this.fetchArchived(fsId, path, `bytes=${expect.size - expect.tail.length}-${expect.size - 1}`);
      const tailBytes = new Uint8Array(await tail.arrayBuffer());
      if (!same(tailBytes.subarray(tailBytes.length - expect.tail.length), expect.tail)) throw new TeraboxError("changed", "The end of the video played from TeraBox differs from the original.");
    }
  }

  // Reads a whole file (bringing a video back, or a check).
  async download(fsId: string | null, path: string): Promise<Uint8Array> {
    const link = await this.playLink(fsId, path);
    let res: Response;
    try {
      res = await fetch(link.url, { headers: link.headers, signal: AbortSignal.timeout(240_000) });
    } catch (error) {
      throw new TeraboxError("network", `The archived file could not be downloaded: ${errMessage(error)}`);
    }
    if (!res.ok) throw new TeraboxError(res.status === 403 ? "changed" : "network", `TeraBox refused the download (HTTP ${res.status}).`);
    return new Uint8Array(await res.arrayBuffer());
  }

  // The whole round trip on a tiny file: login, upload, check, delete.
  async probe(): Promise<{ total: number; used: number } | null> {
    await this.checkLogin();
    const quota = await this.quota();
    await this.ensureFolder();
    const path = `${ARCHIVE_FOLDER}/.connection-check-${Date.now()}.txt`;
    const saved = await this.upload(path, new TextEncoder().encode(`Social Media archive check ${new Date().toISOString()}`), Date.now() + 60_000);
    const found = await this.meta(saved.path);
    if (!found) throw new TeraboxError("changed", "A test file uploaded to TeraBox could not be found afterwards.");
    await this.remove([saved.path]);
    return quota;
  }
}
