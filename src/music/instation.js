// 인라이브 인스테이션 17채널 (어드민 '뮤직 채널' 탭이 켜기/끄기 목록으로 쓴다).
// ⚠️ 앱 MHz-FE src/data/musicChannels.ts 의 DEFS 와 같은 값을 유지한다(채널을 바꾸면 두 곳 모두).
// 재생 주소는 앱에만 있다 — 서버는 id·이름·분류·이미지만 안다.

const COVER = 'https://cdn.inlive.co.kr/inLive/image/instation';

/** [인스테이션 번호, 이미지 번호, 이름, 짧은 이름, 분류] */
const DEFS = [
  [61539, 2, '빌보드 POP 100', 'POP 100', 'pop'],
  [61540, 3, '하루종일 신나는 음악', '신나는', 'pop'],
  [61541, 4, '하루종일 잔잔한 음악', '잔잔한', 'pop'],
  [61542, 5, '가슴을 후벼파는 트로트', '트로트', 'pop'],
  [61543, 6, '아이와 함께 - 창의력과 상상력을 키우는 음악', '키즈', 'pop'],
  [375630, 22, '가을 감성 듬뿍 담은 노래', '가을', 'pop'],
  [377542, 23, '겨울에 어울리는 포근한 노래들', '겨울', 'pop'],
  [61544, 7, '집중할 수 있는 클래식과 뉴에이지', '클래식', 'instrumental'],
  [445734, 119, '통통 튀는 산뜻한 연주', '산뜻한 연주', 'instrumental'],
  [445735, 120, '커피와 잘 어울리는 재즈', '재즈', 'instrumental'],
  [445736, 121, '편안한 독서 & 집중', '독서·집중', 'instrumental'],
  [445738, 123, '마음이 평온해지는 힐링 피아노 연주', '피아노', 'instrumental'],
  [61545, 8, '부슬부슬 운치있는 빗소리', '빗소리', 'asmr'],
  [61546, 9, '해변가로 밀려오는 아름다운 파도소리', '파도소리', 'asmr'],
  [61547, 10, '포근함을 안겨주는 밤소리', '밤소리', 'asmr'],
  [61548, 11, '화창한 날씨의 산뜻한 새소리', '새소리', 'asmr'],
  [61549, 12, '카.공족들을 위한 커피향 같은 소리', '카페', 'asmr'],
];

export const INSTATION_CATEGORY = { pop: '팝·가요', instrumental: '연주·집중', asmr: 'ASMR' };

export const INSTATION = DEFS.map(([seq, img, name, shortName, category]) => ({
  id: `inlive-${seq}`,
  name,
  shortName,
  category,
  cover: `${COVER}/ori_img${img}.png`,
}));

export const INSTATION_IDS = new Set(INSTATION.map((c) => c.id));
