// Web Worker: runs the Voronoi fracture off the main thread so the capture impact never hitches.
import { fractureArrays, resultTransferables, type FractureRequest } from './fractureCore.ts';

const workerScope = self as unknown as {
  onmessage: ((event: MessageEvent<FractureRequest>) => void) | null;
  postMessage: (message: unknown, transfer: ArrayBuffer[]) => void;
};

workerScope.onmessage = (event) => {
  const result = fractureArrays(event.data);
  workerScope.postMessage(result, resultTransferables(result));
};
