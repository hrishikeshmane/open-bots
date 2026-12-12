/**
 * Opens the chosen microphone, or the default one when the chosen one isn't plugged in (T3 web's
 * speech/requestMicrophone, adapted): a missing device is never an error the person sees.
 * Adapted: the Linux desktop app's audio-service retry is left out (bot-web has no desktop
 * bridge), and `devices` can be passed in (tests; otherwise `navigator.mediaDevices`).
 */
type MediaDevicesLike = Pick<MediaDevices, "getUserMedia">;

export async function requestMicrophone(microphoneId: string, signal?: AbortSignal, devices: MediaDevicesLike = navigator.mediaDevices): Promise<MediaStream> {
  const constraints = { audio: microphoneId ? { deviceId: { exact: microphoneId } } : true };
  let stream: MediaStream;
  try {
    stream = await devices.getUserMedia(constraints);
  } catch (error) {
    const name = typeof error === "object" && error !== null && "name" in error ? error.name : "";
    if (!microphoneId || (name !== "OverconstrainedError" && name !== "NotFoundError")) throw error;
    signal?.throwIfAborted();
    stream = await devices.getUserMedia({ audio: true });
  }
  if (signal?.aborted) {
    stream.getTracks().forEach((track) => track.stop());
    signal.throwIfAborted();
  }
  return stream;
}
