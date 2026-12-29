export function apiErrorMessage(detail: unknown, fallback: string): string {
  if (typeof detail === "string") return detail;
  if (Array.isArray(detail)) {
    const first = detail[0];
    if (first && typeof first === "object" && "msg" in first && typeof first.msg === "string") return first.msg;
  }
  if (detail && typeof detail === "object") {
    const value = detail as { phase?: unknown; message?: unknown; stdout?: unknown; stderr?: unknown };
    if (typeof value.message === "string") {
      const phase = typeof value.phase === "string" ? `KiCad ${value.phase} failed: ` : "";
      const output = [
        typeof value.stdout === "string" && value.stdout.trim() ? `stdout: ${value.stdout.trim()}` : "",
        typeof value.stderr === "string" && value.stderr.trim() ? `stderr: ${value.stderr.trim()}` : "",
      ].filter(Boolean);
      return [phase + value.message, ...output].join("\n");
    }
  }
  return fallback;
}

export async function api<T>(path: string, method = "GET", body?: unknown): Promise<T> {
  const r = await fetch("/api" + path, { method, headers: body ? { "Content-Type": "application/json" } : {}, body: body ? JSON.stringify(body) : undefined });
  if (!r.ok) {
    const d = await r.json().catch(() => null);
    throw new Error(apiErrorMessage(d?.detail, `No valid response from the backend (HTTP ${r.status}). It may be stopped or the request timed out. Check the backend terminal.`));
  }
  return r.status === 204 ? (undefined as T) : r.json();
}

function downloadFilename(header: string | null): string {
  if (!header) return "pcb-design-export";
  const utf8 = header.match(/filename\*\s*=\s*UTF-8''([^;]+)/i)?.[1];
  const quoted = header.match(/filename\s*=\s*"([^"]+)"/i)?.[1];
  const plain = header.match(/filename\s*=\s*([^;]+)/i)?.[1]?.trim();
  let name = utf8 ? decodeURIComponent(utf8.replace(/^["']|["']$/g, "")) : (quoted || plain || "pcb-design-export");
  // Prevent header-provided path fragments from becoming a local path.
  name = name.replace(/[\\/:*?"<>|\u0000-\u001f]/g, "_").trim();
  return name || "pcb-design-export";
}

export async function download(path: string): Promise<void> {
  const r = await fetch("/api" + path, {
    method: "GET",
    credentials: "same-origin",
    cache: "no-store",
    headers: { Accept: "application/octet-stream, application/pdf, application/zip, text/csv, application/json" },
  });
  if (!r.ok) {
    const contentType = r.headers.get("content-type") || "";
    let detail: unknown = null;
    if (contentType.includes("json")) {
      const data = await r.json().catch(() => null);
      detail = data?.detail;
    } else {
      detail = await r.text().catch(() => "");
    }
    throw new Error(apiErrorMessage(detail, `Download failed (HTTP ${r.status}).`));
  }
  const blob = await r.blob();
  if (!blob.size) throw new Error("The server returned an empty export. No file was downloaded.");
  const objectUrl = URL.createObjectURL(blob);
  const anchor = document.createElement("a");
  anchor.href = objectUrl;
  anchor.download = downloadFilename(r.headers.get("Content-Disposition"));
  anchor.style.display = "none";
  document.body.appendChild(anchor);
  anchor.click();
  anchor.remove();
  window.setTimeout(() => URL.revokeObjectURL(objectUrl), 30_000);
}
