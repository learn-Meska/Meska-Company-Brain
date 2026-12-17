"use client";

import { Upload } from "tus-js-client";

// Sends a file to a signed upload link (from createSignedUploadUrl) in 6 MB parts, retrying a part when the
// connection drops, so a long recording on a weak connection still arrives. One plain request for the whole
// file failed with "Failed to fetch" whenever the connection blinked during a large upload.
export function uploadResumable(
  bucket: string,
  path: string,
  token: string,
  file: File,
  onProgress?: (percent: number) => void,
): Promise<{ error: string | null }> {
  return new Promise((resolve) => {
    const up = new Upload(file, {
      endpoint: `${process.env.NEXT_PUBLIC_SUPABASE_URL}/storage/v1/upload/resumable/sign`,
      headers: { "x-signature": token, "x-upsert": "false" },
      chunkSize: 6 * 1024 * 1024, // Supabase requires exactly 6 MB parts
      retryDelays: [0, 2000, 5000, 10000, 20000, 30000],
      uploadDataDuringCreation: true,
      removeFingerprintOnSuccess: true,
      metadata: { bucketName: bucket, objectName: path, contentType: file.type || "application/octet-stream", cacheControl: "3600" },
      onProgress: (sent, total) => onProgress?.(total ? Math.floor((sent / total) * 100) : 0),
      onSuccess: () => resolve({ error: null }),
      onError: (e) => resolve({ error: uploadProblem(e) }),
    });
    up.start();
  });
}

function uploadProblem(e: Error) {
  const msg = e.message || "";
  if (/Failed to fetch|NetworkError|network/i.test(msg)) return "The connection kept dropping. Check your internet and try again.";
  if (/413|too large|exceeded/i.test(msg)) return "The file is too large.";
  if (/NotReadableError|could not be read|ERR_UPLOAD_FILE_CHANGED/i.test(msg)) return "The file couldn't be read. Copy it to your computer (not a cloud folder) and try again.";
  return "The upload didn't go through. Try again.";
}
