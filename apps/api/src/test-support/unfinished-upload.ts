import { request as httpRequest, type Server } from "node:http";
import type { AddressInfo } from "node:net";

export type UnfinishedUpload = {
  /** Route path, including any global prefix (e.g. `/api/v1/user-media`). */
  path: string;
  /** Multipart field the declared file is sent under. */
  fileField: string;
  /** Declared file size; only the first 16 KiB are ever sent. */
  fileBytes: number;
  /** Text fields sent before the file part. */
  fields?: Array<[string, string]>;
  headers?: Record<string, string>;
};

/**
 * Sends only the start of a multipart upload whose declared size is `fileBytes`, then waits for
 * the response without ever finishing the body. A status that arrives while the body is still
 * incomplete proves the route answered before anything read the upload. (Streaming a whole
 * oversized body with supertest races the server's early reply: the client can still be writing
 * when the socket closes and see EPIPE / ECONNRESET instead of the status.)
 */
export async function statusForUnfinishedUpload(
  server: Server,
  { path, fileField, fileBytes, fields = [], headers = {} }: UnfinishedUpload,
): Promise<number> {
  if (!server.listening) {
    await new Promise<void>((resolve) => server.listen(0, "127.0.0.1", resolve));
  }
  const { port } = server.address() as AddressInfo;
  const boundary = "----munib-unfinished-upload";
  const head = [
    ...fields.map(
      ([name, value]) =>
        `--${boundary}\r\nContent-Disposition: form-data; name="${name}"\r\n\r\n${value}\r\n`,
    ),
    `--${boundary}\r\nContent-Disposition: form-data; name="${fileField}"; filename="big.png"\r\nContent-Type: image/png\r\n\r\n`,
  ].join("");
  const tail = `\r\n--${boundary}--\r\n`;
  const contentLength = Buffer.byteLength(head) + fileBytes + Buffer.byteLength(tail);

  return new Promise<number>((resolve, reject) => {
    let answered = false;
    const req = httpRequest(
      {
        host: "127.0.0.1",
        port,
        path,
        method: "POST",
        headers: {
          ...headers,
          "content-type": `multipart/form-data; boundary=${boundary}`,
          "content-length": String(contentLength),
        },
      },
      (res) => {
        answered = true;
        res.resume();
        resolve(res.statusCode ?? 0);
        req.destroy();
      },
    );
    req.on("error", (error) => {
      if (!answered) reject(error);
    });
    req.write(head);
    req.write(Buffer.alloc(16 * 1024));
  });
}
