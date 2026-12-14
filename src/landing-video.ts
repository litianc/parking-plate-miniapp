export const LANDING_VIDEO = '/media/video/maskmove.e7272597.mp4';
// ASSETS.fetch can omit Content-Length. The local smoke test verifies this against the file.
const VIDEO_BYTES = 7_834_839;

// Static Assets serves whole files. Safari probes the first two bytes before playing.
export async function serveLandingVideo(request: Request, assets: Fetcher): Promise<Response> {
  const asset = await assets.fetch(request);
  if (asset.status !== 200) return asset;

  const headers = new Headers(asset.headers);
  headers.set('Accept-Ranges', 'bytes');
  const size = Number(headers.get('Content-Length')) || VIDEO_BYTES;
  headers.set('Content-Length', String(size));
  const range = /^bytes=(\d*)-(\d*)$/i.exec(request.headers.get('Range') ?? '');
  const validator = request.headers.get('If-Range');
  if (
    !asset.body ||
    request.method === 'HEAD' ||
    !range ||
    (!range[1] && !range[2]) ||
    (validator && validator !== headers.get('ETag'))
  ) {
    return new Response(asset.body, { headers });
  }

  const start = range[1] ? Number(range[1]) : Math.max(0, size - Number(range[2]));
  const end = range[1] && range[2] ? Math.min(size - 1, Number(range[2])) : size - 1;
  if (start > end) {
    await asset.body.cancel();
    headers.delete('Content-Length');
    headers.set('Content-Range', `bytes */${size}`);
    headers.set('Cache-Control', 'no-store');
    return new Response(null, { status: 416, headers });
  }

  headers.set('Content-Range', `bytes ${start}-${end}/${size}`);
  const length = end - start + 1;
  headers.set('Content-Length', String(length));
  if (length === size) return new Response(asset.body, { status: 206, headers });

  // Keep memory bounded for concurrent seeks. Stop reading once the range is complete.
  let offset = 0;
  const slice = new TransformStream<Uint8Array, Uint8Array>({
    transform(chunk, controller) {
      const next = offset + chunk.byteLength;
      if (next > start) controller.enqueue(chunk.subarray(Math.max(0, start - offset), end + 1 - offset));
      offset = next;
      if (offset > end) controller.terminate();
    },
  });
  const body = asset.body.pipeThrough(slice).pipeThrough(new FixedLengthStream(length));
  return new Response(body, { status: 206, headers });
}
