// 카테고리 목록과 가맹점 이름으로 자동 분류하는 규칙

export interface CategoryDef {
  name: string;
  emoji: string;
  type: 'expense' | 'income';
  /** 분석(지출/수입 합계)에서 제외할지 여부 */
  excluded?: boolean;
  keywords: string[];
}

// 순서가 중요합니다: 더 구체적인 규칙(배달)이 넓은 규칙(쇼핑)보다 먼저 와야 합니다.
export const CATEGORIES: CategoryDef[] = [
  {
    name: '카드대금',
    emoji: '💳',
    type: 'expense',
    excluded: true,
    keywords: ['카드대금', '카드결제대금', '카드 결제대금', '신용카드대금'],
  },
  {
    name: '배달',
    emoji: '🛵',
    type: 'expense',
    keywords: ['배달의민족', '우아한형제들', '배민', '요기요', '쿠팡이츠', '땡겨요', '위대한상상'],
  },
  {
    name: '카페·간식',
    emoji: '☕',
    type: 'expense',
    keywords: [
      '스타벅스', 'STARBUCKS', '투썸', '이디야', '메가커피', '메가엠지씨', 'MGC', '컴포즈', '빽다방', '커피', '카페',
      '폴바셋', '블루보틀', '할리스', '파스쿠찌', '공차', '배스킨', '던킨', '파리바게', '뚜레쥬르', '베이커리', '설빙',
      '탐앤탐스', '매머드', '더벤티', '노티드', '크리스피',
      // 일본
      'DOUTOR', 'TULLY', 'KOMEDA', 'EXCELSIOR', 'BLUE BOTTLE', 'ARABICA', 'COFFEE', ' CAFE',
    ],
  },
  {
    name: '마트·편의점',
    emoji: '🛒',
    type: 'expense',
    keywords: [
      '이마트', 'EMART', '홈플러스', '롯데마트', '코스트코', 'COSTCO', '트레이더스', 'GS25', '지에스25', 'CU ', '씨유',
      '세븐일레븐', '7-ELEVEN', '미니스톱', '노브랜드', '하나로마트', '마트', '컬리', '오아시스', '식자재', '농협하나로',
      'GS더프레시', '슈퍼',
      // 일본 (편의점·슈퍼)
      'LAWSON', 'FAMILYMART', 'FAMIMA', 'SEVEN-ELEVEN', 'SEVENELEVEN', 'SEVEN ELEVEN', 'MINISTOP', 'YAMAZAKI', ' LIFE ',
      'AEON', 'FRESCO', 'HURESUKO', 'IZUMIYA', 'GYOMU', 'MYBASKET', 'MY BASKET', 'SEIYU', 'YOKADO', 'MAXVALU', 'SUPERMARKET',
    ],
  },
  {
    name: '구독',
    emoji: '📺',
    type: 'expense',
    keywords: [
      '넷플릭스', 'NETFLIX', '유튜브', 'YOUTUBE', 'GOOGLE *YouTube', '멜론', '스포티파이', 'SPOTIFY', '왓챠', '티빙', 'TVING',
      '웨이브', '디즈니', 'DISNEY', '쿠팡와우', '와우멤버십', 'APPLE.COM', '애플', 'ICLOUD', '네이버플러스', '밀리의서재', '리디',
      'CHATGPT', 'OPENAI', 'ANTHROPIC', 'CLAUDE', 'NOTION', '노션', 'ADOBE', '어도비', 'MICROSOFT', 'GITHUB',
      'ELEVEN LABS', 'ELEVENLABS', 'MIDJOURNEY', 'CURSOR', 'PERPLEXITY', 'GOOGLE ONE', 'CANVA', 'FIGMA', 'DROPBOX', 'AMAZON PRIME',
    ],
  },
  {
    name: '쇼핑',
    emoji: '🛍️',
    type: 'expense',
    keywords: [
      '쿠팡', 'COUPANG', '네이버페이', '11번가', 'G마켓', '지마켓', '옥션', 'SSG', '무신사', '29CM', '올리브영', '다이소',
      '지그재그', '에이블리', '알리익스프레스', 'ALIEXPRESS', '테무', 'TEMU', 'AMAZON', '아마존', '백화점', '신세계', '유니클로',
      'ZARA', '자라', '오늘의집', '위메프', '티몬', '롯데온', '아울렛', 'H&M', '나이키', 'NIKE', '아디다스',
      // 일본
      'UNIQLO', ' GU ', 'DAISO', 'SERIA', 'CAN DO', 'MUJI', 'NITORI', 'DON QUIJOTE', 'DONKI', 'BIC CAMERA', 'BICCAMERA',
      'YODOBASHI', 'LOFT', 'ABC-MART', 'ABC MART', 'RAKUTEN ICHIBA', 'MERCARI', 'TAKASHIMAYA', 'DAIMARU', 'ISETAN',
    ],
  },
  {
    name: '교통',
    emoji: '🚇',
    type: 'expense',
    keywords: [
      '카카오T', '카카오 T', '택시', '티머니', 'TMONEY', '코레일', 'KORAIL', 'KTX', 'SRT', '에스알', '지하철', '버스',
      '고속버스', '따릉이', '타다', '우티', 'UT ', '캐시비', '레일플러스', '공항철도',
      // 일본
      ' JR ', 'JR-', 'JRWEST', 'JR WEST', 'JREAST', 'JR EAST', 'JR CENTRAL', 'SHINKANSEN', 'ICOCA', 'SUICA', 'PASMO',
      'KEIHAN', 'HANKYU', 'KINTETSU', 'EIZAN', 'RANDEN', 'KYOTO CITY', 'KYOTOSHI', 'OSAKA METRO', 'KOTSU', 'TAXI', 'UBER',
    ],
  },
  {
    name: '자동차',
    emoji: '🚗',
    type: 'expense',
    keywords: [
      '주유', 'SK에너지', 'GS칼텍스', 'S-OIL', '에쓰오일', '현대오일뱅크', '오일뱅크', '하이패스', '주차', '세차', '쏘카',
      'SOCAR', '그린카', '자동차보험', '정비', '타이어',
    ],
  },
  {
    name: '주거·통신',
    emoji: '🏠',
    type: 'expense',
    keywords: [
      'SKT', 'SK텔레콤', 'KT ', '케이티', 'LG유플러스', 'LGU+', '유플러스', '관리비', '전기요금', '한국전력', '한전',
      '도시가스', '가스요금', '수도요금', '월세', '인터넷', '알뜰폰', '헬로모바일',
      // 일본 (전기·가스·수도·통신)
      'DENRYOKU', 'KANSAI ELECTRIC', 'TEPCO', 'OSAKA GAS', 'OSAKAGAS', 'TOKYO GAS', 'TOKYOGAS', 'SUIDO',
      'RAKUTEN MOBILE', 'DOCOMO', 'SOFTBANK', 'KDDI', 'AHAMO', 'LINEMO', 'POVO',
    ],
  },
  {
    name: '의료·건강',
    emoji: '💊',
    type: 'expense',
    keywords: [
      '병원', '의원', '약국', '치과', '한의원', '안과', '피부과', '정형외과', '내과', '이비인후과', '소아과', '검진',
      '헬스', '필라테스', '요가', '피트니스', 'GYM',
      'DRUG', 'MATSUKIYO', 'MATSUMOTOKIYOSHI', 'WELCIA', 'SUNDRUG', 'COCOKARA', 'TSURUHA', 'KOKUMIN', 'PHARMACY', 'CLINIC', 'HOSPITAL',
    ],
  },
  {
    name: '문화·여가',
    emoji: '🎬',
    type: 'expense',
    keywords: [
      'CGV', '메가박스', '롯데시네마', '영화', '인터파크', '예스24', 'YES24', '교보문고', '알라딘', '노래', 'PC방', '피씨방',
      '볼링', '티켓링크', '놀이공원', '에버랜드', '롯데월드', '전시', '미술관', '박물관', '닌텐도', 'NINTENDO', 'STEAM',
      '플레이스테이션',
      'TJOY', 'T-JOY', 'TOHO', 'CINEMA', 'MOVIX', 'ROUND1', 'ROUND ONE', 'KARAOKE', 'BIG ECHO', 'JOYSOUND', 'TSUTAYA',
      'BOOKS', 'BOOKOFF', 'KINOKUNIYA', 'JUNKUDO', 'MUSEUM', 'AQUARIUM', 'UNIVERSAL STUDIOS',
    ],
  },
  {
    name: '여행·숙박',
    emoji: '✈️',
    type: 'expense',
    keywords: [
      '호텔', 'HOTEL', '야놀자', '여기어때', '에어비앤비', 'AIRBNB', '아고다', 'AGODA', '부킹닷컴', 'BOOKING', '항공',
      '대한항공', '아시아나', '제주항공', '진에어', '티웨이', '에어부산', '트립닷컴', 'TRIP.COM', '익스피디아', '모텔',
      '리조트', '펜션', '면세점',
      ' INN ', 'HOSTEL', 'RYOKAN', 'JALAN', 'RAKUTEN TRAVEL', 'PEACH', ' JAL ', ' ANA ', 'KLOOK', 'KKDAY',
    ],
  },
  {
    name: '교육',
    emoji: '📚',
    type: 'expense',
    keywords: ['학원', '클래스101', '인프런', '유데미', 'UDEMY', '패스트캠퍼스', '코세라', '학습지', '교재', '수강료'],
  },
  {
    name: '금융·보험',
    emoji: '🏦',
    type: 'expense',
    keywords: ['보험', '생명', '화재', '손해보험', '대출이자', '이자납입', '연회비', '수수료'],
  },
  {
    name: '생활',
    emoji: '🧴',
    type: 'expense',
    keywords: ['세탁', '미용실', '헤어', '네일', '이발', '바버', '코인빨래', '런드리', '꽃집', '철물', '이케아', 'IKEA'],
  },
  {
    name: '반려동물',
    emoji: '🐾',
    type: 'expense',
    keywords: ['동물병원', '펫', '애견', '애묘', '반려'],
  },
  {
    name: '경조·선물',
    emoji: '🎁',
    type: 'expense',
    keywords: ['축의', '조의', '부조', '선물하기', '기프티콘', '꽃배달'],
  },
  {
    name: '식비',
    emoji: '🍚',
    type: 'expense',
    keywords: [
      '식당', '김밥', '국밥', '치킨', '피자', '버거', '맥도날드', '롯데리아', '버거킹', '맘스터치', 'KFC', '서브웨이', '본죽',
      '한솥', '분식', '고기', '삼겹', '갈비', '초밥', '스시', '라멘', '냉면', '짜장', '중국집', '마라', '쌀국수', '포차',
      '주점', '호프', '맥주', '이자카야', '레스토랑', '뷔페', '아웃백', '빕스', '푸드', '키친', '반점', '식육', '돈까스',
      '돈가스', '우동', '칼국수', '순대', '떡볶이', '도시락', '샐러드', '찌개', '해장', '곱창', '족발', '보쌈', '닭갈비',
      // 일본
      'SUKIYA', 'YOSHINOYA', 'MATSUYA', 'SAIZERIYA', 'GUSTO', 'COCOICHI', 'ICHIBANYA', 'MCDONALD', 'MOS BURGER', 'MOSBURGER',
      'SUSHIRO', 'KURA SUSHI', 'KURASUSHI', 'HAMAZUSHI', 'TENYA', 'MARUGAME', 'NAKAU', 'ICHIRAN', 'IPPUDO', 'TENKAICHI',
      'OHSHO', 'GYOZA', 'RAMEN', 'UDON', 'SOBA', 'SUSHI', 'IZAKAYA', 'RESTAURANT', 'DINING', 'KITCHEN', 'BURGER',
    ],
  },
  { name: '이체', emoji: '🔁', type: 'expense', excluded: true, keywords: [] },
  { name: '기타', emoji: '📦', type: 'expense', keywords: [] },

  // 수입
  { name: '급여', emoji: '💰', type: 'income', keywords: ['급여', '월급', '상여', '성과급', 'SALARY', '임금'] },
  { name: '이자·환급', emoji: '🪙', type: 'income', keywords: ['이자', '환급', '캐시백', '배당', '리워드'] },
  { name: '용돈·기타수입', emoji: '💵', type: 'income', keywords: [] },
  { name: '내 계좌 이체', emoji: '🔁', type: 'income', excluded: true, keywords: [] },
  // 연금·ISA 계좌 안의 배당·분배금처럼 생활비로 쓰지 않는 수입
  { name: '투자·연금', emoji: '📈', type: 'income', excluded: true, keywords: [] },
];

export const CATEGORY_MAP = new Map(CATEGORIES.map((c) => [c.name, c]));

export const EXCLUDED_CATEGORIES = new Set(CATEGORIES.filter((c) => c.excluded).map((c) => c.name));

export function defaultCategory(type: 'expense' | 'income'): string {
  return type === 'income' ? '용돈·기타수입' : '기타';
}

export function emojiOf(name: string): string {
  return CATEGORY_MAP.get(name)?.emoji ?? '📦';
}

export function isValidCategory(name: unknown, type?: 'expense' | 'income'): boolean {
  if (typeof name !== 'string') return false;
  const c = CATEGORY_MAP.get(name);
  return !!c && (!type || c.type === type);
}

export interface UserRule {
  keyword: string;
  category: string;
}

/**
 * 가맹점 이름으로 카테고리를 고릅니다.
 * 사용자가 직접 지정한 규칙(가장 긴 키워드 우선)을 먼저 보고, 없으면 기본 키워드를 봅니다.
 */
export function classify(merchant: string, type: 'expense' | 'income', userRules: UserRule[] = []): string {
  const raw = ` ${merchant} `.toUpperCase();
  const rules = [...userRules].sort((a, b) => b.keyword.length - a.keyword.length);
  for (const r of rules) {
    const c = CATEGORY_MAP.get(r.category);
    if (c && c.type === type && raw.includes(r.keyword.toUpperCase())) return r.category;
  }
  // '스마트스토어'가 '마트'로 잡히지 않도록 미리 지웁니다.
  const target = raw.replace(/스마트/g, '');
  for (const c of CATEGORIES) {
    if (c.type !== type) continue;
    for (const k of c.keywords) {
      if (target.includes(k.toUpperCase())) return c.name;
    }
  }
  return defaultCategory(type);
}
