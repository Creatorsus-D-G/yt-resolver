'use strict';

const CFG = {
  REQ_TIMEOUT: 6000,
  LIST_TIMEOUT: 6000,
  DL_TIMEOUT: 15000,
  PROXY_TIMEOUT: 9000,
  VC_TIMEOUT: 12000,
  CACHE_TTL: 6 * 60 * 60 * 1000,
  RESULT_TTL: 10 * 60 * 1000,
  HIST_SIZE: 10,
  MAX_ATTEMPTS: 8,
  WAVE_SIZE: 3,
  PARALLEL_MULTI: 4,
  RESULT_CACHE_MAX: 60,
  WIKI_TIMEOUT: 8000,
};

const FALLBACK = {
  piped: [
    'https://pipedapi.kavin.rocks',
    'https://pipedapi.adminforge.de',
    'https://api.piped.private.coffee',
    'https://pipedapi.leptons.xyz',
    'https://pipedapi.drgns.space',
    'https://pipedapi.ducks.party',
    'https://pipedapi.reallyaweso.me',
    'https://pipedapi.darkness.services',
    'https://api.piped.yt',
    'https://pipedapi.owo.si'
  ],
  invidious: ['https://yt.chocolatemoo53.com']
};

const CORS_PROXIES = [
  u => 'https://api.allorigins.win/raw?url=' + encodeURIComponent(u),
  u => 'https://corsproxy.io/?url=' + encodeURIComponent(u),
  u => 'https://api.codetabs.com/v1/proxy?quest=' + encodeURIComponent(u)
];

const RE_UC = /^UC[A-Za-z0-9_-]{22}$/;
const RE_ID = [
  /"externalId":"(UC[A-Za-z0-9_-]{22})"/,
  /rel="canonical" href="https:\/\/www\.youtube\.com\/channel\/(UC[A-Za-z0-9_-]{22})"/,
  /"channelId":"(UC[A-Za-z0-9_-]{22})"/
];
const RE_VIDEOS = [
  /"videoCountText":"([^"]+)"/,
  /"videoCountText":\{"runs":\[\{"text":"([^"]+)"/,
  /"videosCountText":\{"runs":\[\{"text":"([^"]+)"/,
  /"content":"([\d.,]+[KMB]?) videos?"/,
  /"([\d.,]+[KMB]?) videos?"/
];
const RE_DESC = [
  /"description":"((?:[^"\\]|\\.)*)"/,
  /property="og:description" content="([^"]*)"/
];
const RE_BLOCK = /consent\.youtube|Before you continue|unusual traffic|captcha/i;

const EXPORT_FIELDS = [
  { key: 'nombre', label: 'Nombre', field: 'name' },
  { key: 'id', label: 'ID', field: 'id' },
  { key: 'link', label: 'Link', field: 'link' },
  { key: 'descripcion', label: 'Descripción', field: 'description' },
  { key: 'videos', label: 'Vídeos', field: 'videos' },
  { key: 'visitas', label: 'Visitas', field: 'totalViews' }
];

const IMG_FORMATS = [
  { key: 'png', label: 'PNG', mime: 'image/png', ext: 'png' },
  { key: 'jpg', label: 'JPG', mime: 'image/jpeg', ext: 'jpg' },
  { key: 'webp', label: 'WebP', mime: 'image/webp', ext: 'webp' }
];

const AVATAR_SIZES = [['0', 'Original'], ['1024', '1024 px'], ['512', '512 px'], ['256', '256 px'], ['176', '176 px'], ['88', '88 px']];
const BANNER_SIZES = [['2560', '2560 px'], ['1707', '1707 px'], ['1060', '1060 px'], ['640', '640 px']];