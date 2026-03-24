/**
 * WeChat ilink Bot API types — extracted from package/src/api/types.ts
 */

export const MessageItemType = {
  TEXT:  1,
  IMAGE: 2,
  VOICE: 3,
  FILE:  4,
  VIDEO: 5,
} as const;

export const MessageType = {
  NONE: 0,
  USER: 1,
  BOT:  2,
} as const;

export const MessageState = {
  NEW:        0,
  GENERATING: 1,
  FINISH:     2,
} as const;

export interface TextItem  { text?: string }
export interface VoiceItem { text?: string; playtime?: number }
export interface FileItem  { file_name?: string; len?: string }

export interface MessageItem {
  type?:        number;
  msg_id?:      string;
  text_item?:   TextItem;
  voice_item?:  VoiceItem;
  file_item?:   FileItem;
  image_item?:  Record<string, unknown>;
  video_item?:  Record<string, unknown>;
}

export interface WeixinMessage {
  from_user_id?:  string;
  to_user_id?:    string;
  client_id?:     string;
  message_type?:  number;
  message_state?: number;
  item_list?:     MessageItem[];
  context_token?: string;
  create_time_ms?: number;
  session_id?:    string;
}

export interface GetUpdatesResp {
  ret?:                    number;
  errcode?:                number;
  errmsg?:                 string;
  msgs?:                   WeixinMessage[];
  get_updates_buf?:        string;
  longpolling_timeout_ms?: number;
}
