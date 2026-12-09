import type { Action, AzureThaiVoice, Camera, Effect, Expression, Shot, Slot } from '@clip/core';

export const EXPRESSION_LABEL: Record<Expression, string> = {
  normal: 'ปกติ',
  happy: 'ดีใจ',
  smug: 'กวน',
  angry: 'โกรธ',
  sad: 'เศร้า',
  shocked: 'ตกใจ',
  crying: 'ร้องไห้',
};

export const ACTION_LABEL: Record<Action, string> = {
  idle: 'ยืนเฉยๆ',
  point: 'ชี้',
  wave: 'โบกมือ',
  walk_in: 'เดินเข้า',
  walk_out: 'เดินออก',
};

export const EFFECT_LABEL: Record<Effect, string> = {
  tears: 'น้ำตา',
  sweat: 'เหงื่อ',
  anger_mark: 'เส้นโกรธ',
  shock_lines: 'ตกใจ',
};

export const CAMERA_LABEL: Record<Camera, string> = {
  static: 'นิ่ง',
  zoom_in: 'ซูมเข้า',
  zoom_out: 'ซูมออก',
  pan_left: 'แพนซ้าย',
  pan_right: 'แพนขวา',
  shake: 'สั่น',
};

export const SLOT_LABEL: Record<Slot, string> = { left: 'ซ้าย', center: 'กลาง', right: 'ขวา' };

type Facing = Shot['characters'][number]['facing'];
export const FACING_LABEL: Record<Facing, string> = { left: 'หันซ้าย', right: 'หันขวา' };

export const VOICE_LABEL: Record<AzureThaiVoice, string> = {
  'th-TH-PremwadeeNeural': 'เปรมวดี (หญิง)',
  'th-TH-NiwatNeural': 'นิวัฒน์ (ชาย)',
  'th-TH-AcharaNeural': 'อัจฉรา (หญิง)',
};
