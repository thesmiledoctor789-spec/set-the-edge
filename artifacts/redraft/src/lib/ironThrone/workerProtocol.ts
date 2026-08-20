import type {
  IronThroneStudyOptions,
  IronThroneStudyResult,
} from "./types";

export type IronThroneWorkerOptions = Omit<
  IronThroneStudyOptions,
  "cancel" | "progress"
>;

export type IronThroneWorkerRequest = {
  type: "run";
  runId: string;
  options: IronThroneWorkerOptions;
};

export type IronThroneWorkerResponse =
  | {
      type: "progress";
      runId: string;
      phase: string;
      progress: number;
    }
  | {
      type: "complete";
      runId: string;
      result: IronThroneStudyResult;
    }
  | {
      type: "error";
      runId: string;
      message: string;
    };