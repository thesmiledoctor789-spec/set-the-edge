import type { IronThroneStudyResult } from "./types";
import type {
  IronThroneWorkerOptions,
  IronThroneWorkerRequest,
  IronThroneWorkerResponse,
} from "./workerProtocol";

export interface IronThroneRunCallbacks {
  onProgress?: (phase: string, progress: number) => void;
}

export class IronThroneWorkerClient {
  private worker: Worker | null = null;
  private rejectActive: ((reason: Error) => void) | null = null;

  run(
    options: IronThroneWorkerOptions,
    callbacks: IronThroneRunCallbacks = {},
  ): Promise<IronThroneStudyResult> {
    this.cancel();
    const worker = new Worker(
      new URL("./ironThrone.worker.ts", import.meta.url),
      { type: "module" },
    );
    this.worker = worker;
    const runId = `${Date.now()}-${Math.random().toString(36).slice(2)}`;

    return new Promise<IronThroneStudyResult>((resolve, reject) => {
      this.rejectActive = reject;

      const finish = () => {
        worker.terminate();
        if (this.worker === worker) this.worker = null;
        this.rejectActive = null;
      };

      worker.onmessage = (
        event: MessageEvent<IronThroneWorkerResponse>,
      ) => {
        const message = event.data;
        if (message.runId !== runId) return;
        if (message.type === "progress") {
          callbacks.onProgress?.(message.phase, message.progress);
          return;
        }
        finish();
        if (message.type === "complete") resolve(message.result);
        else reject(new Error(message.message));
      };

      worker.onerror = (event) => {
        finish();
        reject(new Error(event.message || "The simulation worker failed."));
      };

      const request: IronThroneWorkerRequest = {
        type: "run",
        runId,
        options,
      };
      worker.postMessage(request);
    });
  }

  cancel(): void {
    if (!this.worker) return;
    this.worker.terminate();
    this.worker = null;
    const reject = this.rejectActive;
    this.rejectActive = null;
    reject?.(new Error("Simulation cancelled."));
  }
}