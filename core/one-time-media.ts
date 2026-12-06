/**
 * The topic chat's "this time" words for images and videos (zh-TW, zh-CN, en). Only clear, explicit phrases count; anything else
 * returns nothing and the settings decide. The result wins over the settings for one run and is never saved.
 */
export interface OneTimeMedia {
  visualMode?: "off" | "on";
  videoMode?: "off" | "on";
}

const ZH_NOW = "(?:這次|这次|本次|這回|这回)";
const ZH_NO = "(?:不要|不用|不需要|別|别|不)";
const ZH_YES = "(?:要找|要|需要|加|附上|附|找|放|搜尋|搜索)";
const ZH_FIND = "(?:找|搜尋|搜索|加|放|附上|附|用)?";
const ZH_IMAGE = "(?:圖片|图片|圖像|图像|插圖|插图|配圖|配图|圖|图)(?![表形示解書书譜谱])";
const ZH_VIDEO = "(?:影片|视频|視頻)";

const IMAGE_OFF = [
  new RegExp(`${ZH_NOW}\\s*${ZH_NO}\\s*${ZH_FIND}\\s*${ZH_IMAGE}`),
  /\b(?:no|without|skip)\s+(?:any\s+)?(?:images?|pictures?|photos?)\b/i
];
const IMAGE_ON = [
  new RegExp(`${ZH_NOW}\\s*${ZH_YES}\\s*${ZH_IMAGE}`),
  /\b(?:with|include|add)\s+(?:some\s+)?(?:images?|pictures?)\b/i
];
const VIDEO_OFF = [
  new RegExp(`${ZH_NOW}\\s*${ZH_NO}\\s*${ZH_FIND}\\s*${ZH_VIDEO}`),
  /\b(?:no|without|skip)\s+(?:any\s+)?(?:youtube\s+)?videos?\b/i
];
const VIDEO_ON = [
  new RegExp(`${ZH_NOW}\\s*${ZH_YES}\\s*${ZH_VIDEO}`),
  new RegExp(`(?<!${ZH_NO}\\s*)附上?\\s*${ZH_VIDEO}`),
  /\b(?:with|include|add)\s+(?:some\s+)?(?:youtube\s+)?videos?\b/i
];

const hit = (patterns: RegExp[], text: string): boolean => patterns.some(pattern => pattern.test(text));

function modeOf(off: RegExp[], on: RegExp[], text: string): "off" | "on" | undefined {
  const wantsOff = hit(off, text);
  const wantsOn = hit(on, text);
  if (wantsOff === wantsOn) return undefined;
  return wantsOff ? "off" : "on";
}

export function oneTimeMediaFrom(text: string): OneTimeMedia {
  const visualMode = modeOf(IMAGE_OFF, IMAGE_ON, text);
  const videoMode = modeOf(VIDEO_OFF, VIDEO_ON, text);
  return { ...(visualMode ? { visualMode } : {}), ...(videoMode ? { videoMode } : {}) };
}
