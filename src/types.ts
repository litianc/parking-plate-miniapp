export interface Env {
  ASSETS?: Fetcher;
  MOVE_CAR_KV: KVNamespace;
  FEEDBACK_KV?: KVNamespace;
  ADMIN_PASSWORD?: string;
  EVOLUTION_API_TOKEN?: string;
  PUBLIC_BASE_URL?: string;
  DEFAULT_PLATE_TOKEN?: string;
  FEISHU_WEBHOOK_URL?: string;
  FEISHU_WEBHOOK_SECRET?: string;
  FEISHU_APP_ID?: string;
  FEISHU_APP_SECRET?: string;
  FEISHU_BITABLE_APP_TOKEN?: string;
  FEISHU_BITABLE_TABLE_ID?: string;
  PUSHPLUS_TOKEN?: string;
  PUSHPLUS_TOPIC?: string;
  BARK_URL?: string;
  GENERIC_WEBHOOK_URL?: string;
  FALLBACK_OWNER_CONTACT?: string;
}

export type OwnerMode = 'active' | 'quick_back' | 'dnd';

export type ScenarioCode = 'blocked' | 'window_open' | 'lights_charge' | 'urgent';

export type RequestStatus = 'pending' | 'claimed' | 'completed' | 'wrong_car';

export type ResponderRole = '车主' | '家人';

export type PlateStyle = 'obsidian' | 'glacier' | 'family';

export type PushPlusFreeChannel = 'wechat' | 'app' | 'cmcc' | 'cp' | 'extension';

export type PushPlusEscalationMode = 'voice' | 'sms' | 'sms_and_voice' | 'free_only';

export const PUSHPLUS_FREE_CHANNELS: readonly PushPlusFreeChannel[] = [
  'wechat',
  'app',
  'cmcc',
  'cp',
  'extension',
];

export const PUSHPLUS_ESCALATION_MODES: readonly PushPlusEscalationMode[] = [
  'voice',
  'sms',
  'sms_and_voice',
  'free_only',
];

export interface CarSettings {
  carTitle: string;
  maskedPlate: string;
  showPlate: boolean;
  slogan: string;
  ownerMode: OwnerMode;
  cooldownSeconds: number;
  noLocDelaySeconds: number;
  dailyLimit: number;
  pushplusChannels: PushPlusFreeChannel[];
  urgeAfterSeconds: number;
  escalationMode: PushPlusEscalationMode;
  fallbackPhoneEnabled: boolean;
  fallbackAfterUrgeSeconds: number;
  plateToken: string;
  updatedAt: number;
}

export interface GeoPoint {
  wgsLat: number;
  wgsLng: number;
  gcjLat: number;
  gcjLng: number;
  bdLat?: number;
  bdLng?: number;
  accuracy?: number;
}

export type NotifyChannelName =
  | 'feishu'
  | 'pushplus'
  | 'pushplus:app'
  | 'pushplus:cmcc'
  | 'pushplus:cp'
  | 'pushplus:extension'
  | 'pushplus:sms'
  | 'pushplus:voice'
  | 'bark'
  | 'webhook';

export interface NotifyChannelResult {
  channel: NotifyChannelName;
  ok: boolean;
  detail: string;
}

export interface MoveRequestRecord {
  id: string;
  confirmToken: string;
  plateTokenSnapshot: string;
  scenario: ScenarioCode;
  scenarioLabel: string;
  note: string;
  requesterPhone?: string;
  location?: GeoPoint;
  hasLocation: boolean;
  deviceHash: string;
  status: RequestStatus;
  claimedBy?: ResponderRole;
  eta?: string;
  ownerReply?: string;
  createdAt: number;
  updatedAt: number;
  claimedAt?: number;
  completedAt?: number;
  urgedAt?: number;
  urgeCount?: number;
  contactSharedByOwner?: boolean;
  sharedContactOverride?: string;
  fallbackUnlockedAt?: number;
  notifyResults?: NotifyChannelResult[];
}

export interface PublicRequestStatus {
  id: string;
  status: RequestStatus;
  scenario: ScenarioCode;
  scenarioLabel: string;
  claimedBy?: ResponderRole;
  eta?: string;
  ownerReply?: string;
  createdAt: number;
  updatedAt: number;
  claimedAt?: number;
  completedAt?: number;
  urgedAt?: number;
  contactShared?: boolean;
  fallbackUnlockAt?: number;
}

export interface BlockedDeviceRecord {
  deviceHash: string;
  reason: string;
  requestId?: string;
  blockedAt: number;
  expiresAt: number;
}

export const SCENARIO_MAP: Record<ScenarioCode, string> = {
  blocked: '🚧 挡路挪车',
  window_open: '🪟 车窗未关',
  lights_charge: '💡 车灯/充电异常',
  urgent: '🙏 加急联系',
};

export const OWNER_MODE_META: Record<OwnerMode, { label: string; badge: string; hint: string }> = {
  active: {
    label: '正常接收',
    badge: '在线接收通知',
    hint: '收到提醒后会第一时间下楼处理',
  },
  quick_back: {
    label: '临时停靠，很快回',
    badge: '临时停靠 · 很快回',
    hint: '车主就在附近，扫码即可强提醒联系',
  },
  dnd: {
    label: '免打扰',
    badge: '当前免打扰模式',
    hint: '如遇紧急挡路或安全问题，仍可发送通知',
  },
};

export type FeedbackCategory = 'bug' | 'ux' | 'feature' | 'copy';

export type FeedbackPageContext = 'landing' | 'demo' | 'scan_flow' | 'plate' | 'other';

export type FeedbackSubmissionStatus = 'new' | 'triaged' | 'duplicate' | 'rejected';

export type EvolutionPlanStatus = 'planned' | 'in_progress' | 'shipped' | 'declined';

export type EvolutionRiskTier = 'auto' | 'human-review';

export const FEEDBACK_CATEGORIES: readonly FeedbackCategory[] = ['bug', 'ux', 'feature', 'copy'];

export const FEEDBACK_PAGE_CONTEXTS: readonly FeedbackPageContext[] = [
  'landing',
  'demo',
  'scan_flow',
  'plate',
  'other',
];

export const EVOLUTION_PLAN_STATUSES: readonly EvolutionPlanStatus[] = [
  'planned',
  'in_progress',
  'shipped',
  'declined',
];

export const EVOLUTION_RISK_TIERS: readonly EvolutionRiskTier[] = ['auto', 'human-review'];

export interface FeedbackSubmission {
  id: string;
  category: FeedbackCategory;
  pageContext: FeedbackPageContext;
  title: string;
  detail: string;
  nickname?: string;
  deviceHash: string;
  status: FeedbackSubmissionStatus;
  planId?: string;
  triageReason?: string;
  createdAt: number;
  updatedAt: number;
}

export interface PublicEvolutionPlanItem {
  id: string;
  category: FeedbackCategory;
  publicTitle: string;
  publicSummary: string;
  status: EvolutionPlanStatus;
  tier: EvolutionRiskTier;
  mergedCount: number;
  issueNumber?: number;
  issueUrl?: string;
  prNumber?: number;
  prUrl?: string;
  createdAt: number;
  updatedAt: number;
  shippedAt?: number;
}

export interface StoredEvolutionBoard {
  lastTriagedAt: number | null;
  items: PublicEvolutionPlanItem[];
}

export interface PublicEvolutionBoard {
  enabled: boolean;
  pendingCount: number;
  lastTriagedAt: number | null;
  formTicket: string | null;
  items: PublicEvolutionPlanItem[];
}
