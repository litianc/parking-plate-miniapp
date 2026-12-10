export interface Env {
  MOVE_CAR_KV: KVNamespace;
  ADMIN_PASSWORD?: string;
  PUBLIC_BASE_URL?: string;
  DEFAULT_PLATE_TOKEN?: string;
  FEISHU_WEBHOOK_URL?: string;
  FEISHU_WEBHOOK_SECRET?: string;
  PUSHPLUS_TOKEN?: string;
  PUSHPLUS_TOPIC?: string;
  BARK_URL?: string;
  GENERIC_WEBHOOK_URL?: string;
}

export type OwnerMode = 'active' | 'quick_back' | 'dnd';

export type ScenarioCode = 'blocked' | 'window_open' | 'lights_charge' | 'urgent';

export type RequestStatus = 'pending' | 'claimed' | 'completed' | 'wrong_car';

export type ResponderRole = '车主' | '家人';

export type PlateStyle = 'obsidian' | 'glacier' | 'family';

export interface CarSettings {
  carTitle: string;
  maskedPlate: string;
  showPlate: boolean;
  slogan: string;
  ownerMode: OwnerMode;
  cooldownSeconds: number;
  noLocDelaySeconds: number;
  dailyLimit: number;
  plateToken: string;
  updatedAt: number;
}

export interface GeoPoint {
  wgsLat: number;
  wgsLng: number;
  gcjLat: number;
  gcjLng: number;
  accuracy?: number;
}

export interface NotifyChannelResult {
  channel: 'feishu' | 'pushplus' | 'bark' | 'webhook';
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
