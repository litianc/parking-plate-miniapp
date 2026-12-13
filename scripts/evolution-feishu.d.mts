import type { execFileSync } from 'node:child_process';
import type { existsSync, readFileSync } from 'node:fs';
import type { homedir } from 'node:os';
import type {
  EvolutionPlanStatus,
  EvolutionRiskTier,
  FeedbackCategory,
  FeedbackPageContext,
  FeedbackSubmission,
  PublicEvolutionPlanItem,
} from '../src/types';
import type { EvolutionFeedbackUpdateInput, EvolutionPlanUpsertInput } from '../src/feedback';
import type { SanitizedTriageSubmission } from './evolution-fetch.mjs';

export declare const FEISHU_HTTP_TIMEOUT_MS: number;
export declare const FEISHU_STATUS_OPTIONS: readonly string[];

export interface FeishuUrlField {
  text: string;
  link: string;
}

export type FeishuRecordStatus = '待分拣' | '已立项' | '重复合并' | '开发中' | '已上线' | '垃圾拦截';

export interface FeishuConfigResolved {
  configured: true;
  appId: string;
  appSecret: string;
  appToken: string;
  tableId: string;
  sources: {
    appId: string | null;
    appSecret: string | null;
    appToken: string | null;
    tableId: string | null;
  };
}

export interface FeishuConfigUnresolved {
  configured: false;
  missing: string[];
  invalid?: string;
}

export interface FeishuBitableUpdateFields {
  当前状态: FeishuRecordStatus;
  风险分级?: 'tier:auto' | 'tier:human-review';
  公开计划标题?: string;
  'GitHub Issue'?: FeishuUrlField;
  'GitHub PR'?: FeishuUrlField;
  处理备注: string;
}

export interface FeishuBitableCreateFields extends FeishuBitableUpdateFields {
  feedbackId: string;
  原始标题: string;
  原始详情: string;
  分类: FeedbackCategory;
  页面模块: FeedbackPageContext;
  访客昵称: string;
  提交时间: number;
}

export interface FeishuUpsertAction {
  feedbackId: string;
  updateStatus: 'triaged' | 'duplicate' | 'rejected';
  planId: string | null;
  feishuStatus: FeishuRecordStatus;
  updateFields: FeishuBitableUpdateFields;
  createFields: FeishuBitableCreateFields;
}

export interface FeishuPlanStatusSyncAction {
  planId: string;
  matchPublicTitle: string;
  nextPublicTitle: string;
  feishuStatus: FeishuRecordStatus;
  updateFields: Partial<FeishuBitableUpdateFields>;
  duplicateUpdateFields: Partial<FeishuBitableUpdateFields>;
}

export interface FeishuTriageSyncResult {
  ok: boolean;
  dryRun: boolean;
  skipped: boolean;
  reason?: string;
  actions: FeishuUpsertAction[];
  planSyncActions: FeishuPlanStatusSyncAction[];
  created: number;
  updated: number;
  failed: number;
  errors: string[];
}

export declare function redactFeishuCliError(raw: unknown, secrets?: readonly string[]): string;

export declare function resolveFeishuBitableConfig(options?: {
  env?: Readonly<Record<string, string | undefined>>;
  homedirImpl?: typeof homedir;
  readFileSyncImpl?: typeof readFileSync;
  existsSyncImpl?: typeof existsSync;
  execFileSyncImpl?: typeof execFileSync;
  platform?: NodeJS.Platform;
}): FeishuConfigResolved | FeishuConfigUnresolved;

export declare function mapPlanStatusToFeishu(planStatus?: EvolutionPlanStatus): FeishuRecordStatus;

export declare function mapTriageStatusToFeishu(
  updateStatus: 'triaged' | 'duplicate' | 'rejected' | string,
  planStatus?: EvolutionPlanStatus,
): FeishuRecordStatus;

export declare function formatFeishuTier(
  tier?: EvolutionRiskTier,
): 'tier:auto' | 'tier:human-review' | undefined;

export declare function formatFeishuIssueUrl(
  issueNumber?: number,
  issueUrl?: string,
): FeishuUrlField | undefined;

export declare function formatFeishuPrUrl(prNumber?: number, prUrl?: string): FeishuUrlField | undefined;

export declare function buildFeishuNote(options?: {
  updateStatus?: string;
  plan?: Partial<PublicEvolutionPlanItem>;
  triageReason?: string;
}): string;

export declare function buildFeishuUpsertActions(options?: {
  pendingSnapshot?: readonly (FeedbackSubmission | SanitizedTriageSubmission)[];
  boardSnapshot?: readonly PublicEvolutionPlanItem[];
  updates?: readonly EvolutionFeedbackUpdateInput[];
  upsertPlans?: readonly EvolutionPlanUpsertInput[];
}): FeishuUpsertAction[];

export declare function buildFeishuPlanStatusSyncActions(options?: {
  boardSnapshot?: readonly PublicEvolutionPlanItem[];
  upsertPlans?: readonly EvolutionPlanUpsertInput[];
}): FeishuPlanStatusSyncAction[];

export declare function syncTriageToFeishuBitable(options?: {
  pendingSnapshot?: readonly (FeedbackSubmission | SanitizedTriageSubmission)[];
  boardSnapshot?: readonly PublicEvolutionPlanItem[];
  updates?: readonly EvolutionFeedbackUpdateInput[];
  upsertPlans?: readonly EvolutionPlanUpsertInput[];
  dryRun?: boolean;
  skipFeishu?: boolean;
  env?: Readonly<Record<string, string | undefined>>;
  fetchImpl?: typeof fetch;
  execFileSyncImpl?: typeof execFileSync;
  homedirImpl?: typeof homedir;
  readFileSyncImpl?: typeof readFileSync;
  existsSyncImpl?: typeof existsSync;
  platform?: NodeJS.Platform;
  logger?: (msg: string) => void;
  timeoutMs?: number;
}): Promise<FeishuTriageSyncResult>;
