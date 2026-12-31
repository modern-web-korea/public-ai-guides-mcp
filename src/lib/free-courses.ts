// Free online courses by public institutions, shown on the pages of the guides they go with and
// at the end of MCP results (mcp.ts).
// List a course only after opening its official page: free, online, and open to anyone.
// Client-safe and pure; tested.
export type FreeCourse = {
  title: string;
  body: string;
  links: readonly { label: string; url: string }[];
  docKeys: readonly string[];
  /** Its subject. MCP adds the course only when the question names it; keep it narrow. */
  subject: RegExp;
};

export const FREE_COURSES: readonly FreeCourse[] = [
  {
    // Checked 2026-12-31: notices 973 (poster: 무료교육, 상시 운영, 회원가입 후 신청) and 982.
    title: "가명정보 처리 방법을 무료 강의로 배워 보세요",
    body: "개인정보보호위원회와 한국인터넷진흥원의 '가명정보 지원 플랫폼'에서 온라인으로 들을 수 있습니다. 공통 과정(13시간), 데이터 제공 과정(18시간), 연구·활용 과정(18시간)이 상시 열려 있습니다. 회원가입을 한 뒤 신청하세요.",
    links: [
      {
        label: "강의 보러 가기",
        url: "https://dataprivacy.go.kr/selectProfessionalTrainingList.do",
      },
    ],
    docKeys: [
      "pipc-pseudonym-2026-03",
      "pipc-genai-dev-2025-08",
      "pipc-risk-model-2026-12",
      "pipc-public-ax-2026-07",
      "pipc-agentic-2026-12",
      "mohw-health-data-2025-12",
    ],
    // A word before it must be one of these: 국가명 정보, 평가 명령 and 장비식별 are other subjects.
    subject:
      /(?:(?<!\p{L})|(?<=정보|데이터|ai|ㆍ))(?:가명\s*(?:정보|처리|화|데이터|결합|[·ㆍ・,/]\s*익명|으로\s*처리)|비식별)/iu,
  },
  {
    // Checked 2026-12-31: both pages show the video (5:17 and 6:52) without signing in.
    title: "KRDS 적용 방법을 영상으로 배워 보세요",
    body: "KRDS 누리집의 튜토리얼 영상 두 편을 로그인 없이 볼 수 있습니다. 디자이너용(약 5분)은 디자인 라이브러리와 토큰 사용법을, 개발자용(약 7분)은 컴포넌트 설치와 스타일 수정 방법을 알려 줍니다.",
    links: [
      {
        label: "디자이너용 영상 보기",
        url: "https://www.krds.go.kr/html/site/outline/outline_02.html",
      },
      {
        label: "개발자용 영상 보기",
        url: "https://www.krds.go.kr/html/site/outline/outline_03.html",
      },
    ],
    docKeys: ["krds-uiux-2025-08", "krds-site"],
    // "디자인 시스템" alone can mean how to design any system.
    subject:
      /krds|(?:정부|공공(?:\s*기관)?)\s*디자인\s*시스템|\b(?:ui\s*(?:(?:[/·ㆍ・,&-]|와|및)\s*)?ux|ux\s*(?:(?:[/·ㆍ・,&-]|와|및)\s*)?ui)/i,
  },
  {
    // Checked 2026-12-31: the institute's own channel, 9:35, made for this very guideline.
    title: "이 가이드라인을 소개하는 영상을 먼저 보세요",
    body: "식품의약품안전평가원이 가이드라인의 이해를 돕기 위해 만든 영상입니다. 길이는 약 10분이고 로그인 없이 볼 수 있습니다.",
    links: [{ label: "영상 보러 가기", url: "https://www.youtube.com/watch?v=13PRP6FDRh8" }],
    docKeys: ["mfds-llm-device-2026-06"],
    subject: /의료\s*기기/,
  },
  {
    // Checked 2026-12-31: fee 무료, applications 2026-01-01 to 2027-12-31. Check again after that.
    // Open to people outside Seoul too (portal notice 534096, Q6).
    title: "생성형 AI와 저작권 이슈를 10분 강의로 살펴보세요",
    body: "한국저작권위원회가 만든 온라인 강의를 서울시평생학습포털에서 무료로 들을 수 있습니다. 로그인한 뒤 신청하세요.",
    links: [
      {
        label: "강의 보러 가기",
        url: "https://sll.seoul.go.kr/lms/requestCourse/doDetailInfo.do?asp_id=ASP00001&class_no=01&course_gubun=1&course_id=S302920250226191408&main_se=lie&mnid=202412426668",
      },
    ],
    docKeys: ["kcc-dispute-2025-06"],
    subject: /저작(?:권|물|자|재산|인격)/,
  },
];

export function freeCourse(docKey: string): FreeCourse | undefined {
  return FREE_COURSES.find((course) => course.docKeys.includes(docKey));
}
