/// <reference lib="webworker" />

import { runIronThroneStudy } from "./index";
import type {
  IronThroneWorkerRequest,
  IronThroneWorkerResponse,
} from "./workerProtocol";

const workerScope = self as DedicatedWorkerGlobalScope;

function send(message: IronThroneWorkerResponse): void {
  workerScope.postMessage(message);
}

workerScope.onmessage = async (
  event: MessageEvent<IronThroneWorkerRequest>,
) => {
  if (event.data.type !== "run") return;
  const { runId, options } = event.data;

  try {
    const result = await runIronThroneStudy({
      ...options,
      progress: (phase, progress) => {
        send({ type: "progress", runId, phase, progress });
      },
    });
    send({ type: "complete", runId, result });
  } catch (error) {
    send({
      type: "error",
      runId,
      message: error instanceof Error ? error.message : String(error),
    });
  }
};

export {};