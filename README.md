# 공공 AI 가이드 모음집 MCP

[공공 AI 가이드 모음집](https://guides.modernweblabs.com)의 MCP(Model Context Protocol) 서버 코드입니다. Claude나 Codex 같은 AI 앱에 연결하면 한국 공공기관이 만든 AI 안내서를 대화하면서 찾을 수 있습니다.

검증과 참고를 위해 공개합니다. 검색어를 어떻게 처리하는지, 문서의 이용 조건에 따라 본문을 얼마나 내보내는지 누구나 코드로 확인할 수 있습니다. 내려받아 바로 실행하는 제품은 아닙니다. MCP를 쓰려면 [연결 안내](https://guides.modernweblabs.com/connect)를 보세요.

## 코드로 확인하는 내용

| 내용 | 위치 |
|---|---|
| 도구 세 개가 모두 읽기 전용임 | `src/lib/mcp.server.ts`의 `createServer` |
| 검색어를 저장하거나 로그에 남기지 않음 | `src/lib/search.server.ts`의 `searchForMcp`, `queryIndexes` |
| IP 주소를 읽지 않음 | `src/lib/mcp.server.ts`의 `handleMcpRequest` |
| 언어 모델을 호출하지 않음 | `src/lib/mcp.server.ts`, `src/lib/search.server.ts` |
| 이용 조건에 따라 발췌 길이를 제한함 | `src/lib/mcp.ts`의 `mcpExcerptLimit` |
| 검색하기 전에 횟수를 세고, 세지 못하면 검색하지 않음 | `drizzle/migrations/0006_mcp_quota_tables.sql`, `searchForMcp` |

발췌는 법령이나 공공누리 제1유형처럼 이용이 자유로운 문서에서 최대 800자, 공공누리 제4유형 문서에서 최대 160자입니다. 허락을 확인하고 있거나 이용 조건이 목록에 없는 문서는 본문을 보내지 않습니다.

문서 링크는 모두 공공 AI 가이드 모음집의 문서 페이지로 연결됩니다. 본문을 보내지 않는 문서는 그 페이지에서 '공식 사이트에서 보기'를 누르면 원문을 볼 수 있습니다.

찾은 문서와 짝이 되는 공공기관 무료 강의가 있고 검색어에 그 강의의 주제가 들어 있으면 결과 끝에 제목과 링크를 붙입니다. 강의 목록은 `src/lib/free-courses.ts`에 있습니다.

## 검색어가 전달되는 곳

`search_guides`로 보낸 검색어는 문서를 찾기 위해 Lovable의 커넥터 게이트웨이를 거쳐 LlamaCloud로 전송됩니다. 위 표는 이 코드의 동작만 설명합니다. Lovable과 LlamaCloud, 연결한 AI 앱이 무엇을 기록하는지는 여기서 알 수 없습니다. 검색어에 개인정보를 넣지 마세요.

## 운영 코드와 다른 점

공개본은 비공개 저장소의 운영 코드에서 스크립트로 만듭니다. 기준 커밋과 그 날짜는 `SOURCE.json`에 있습니다. 비공개 저장소의 커밋이라 외부에서는 열어 볼 수 없습니다. 공개본이 있다고 해서 운영 서버가 똑같은 코드를 실행한다는 사실까지 증명되지는 않습니다.

- **그대로 복사한 파일:** `mcp.server.ts`, `mcp.ts`, `documents.ts`, `free-courses.ts`, `search.ts`, `web-pages.ts`, `client.server.ts`, `src/routes/mcp.ts`, `mcp.test.ts`, SQL 파일입니다.
- **필요한 부분만 옮긴 파일:** `search.server.ts`, `documents.server.ts`, `seo.ts`입니다. 웹사이트 검색과 원문 PDF 제공 코드는 뺐습니다. 옮긴 함수의 내용은 바꾸지 않았습니다.
- **바꾼 코드:** LlamaCloud 색인 ID를 환경 변수 `LLAMACLOUD_INDEX_IDS`로 옮겼습니다.
- **새로 쓴 파일:** DB 타입(`types.ts`)과 설정 파일입니다. DB 타입에는 이 코드가 쓰는 항목만 있습니다.
- **줄인 데이터:** `data/`에는 시험에 필요한 항목만 있습니다.

## 시험 실행

[Bun](https://bun.sh)이 필요합니다. 시험은 모의 응답을 쓰므로 키가 없어도 됩니다.

```bash
bun install --frozen-lockfile
bun run test
bun run typecheck
```

`src/routes/mcp.ts`는 운영 사이트의 TanStack Start 라우트를 보여 주는 참고 파일이라 타입 검사에서 뺐습니다.

## 직접 운영하려는 경우

이 코드는 Lovable 환경에 맞춰져 있습니다. 다른 곳에서 쓰려면 다음을 준비하고 고쳐야 합니다.

- **요청 처리:** `handleMcpRequest`는 표준 `Request`를 받아 `Response`를 돌려줍니다. 쓰는 서버의 라우트에 연결합니다.
- **DB:** Supabase에 `documents` 테이블을 만들고 SQL 파일을 적용합니다. 필요한 열은 `src/integrations/supabase/types.ts`에 있습니다. MCP는 `mcp_settings.enabled`를 `true`로 바꾸기 전까지 모든 도구를 거절합니다.
- **검색:** LlamaCloud 색인이 필요합니다. Lovable을 쓰지 않는다면 `src/lib/search.server.ts`의 `queryIndexes`에서 주소와 인증 방식을 바꿉니다.
- **주소:** `src/lib/seo.ts`의 `SITE_URL`과 `src/lib/mcp.ts`의 `MCP_ALLOWED_ORIGINS`를 바꿉니다.
- **환경 변수:** `SUPABASE_URL`, `SUPABASE_PUBLISHABLE_KEY`, `SUPABASE_SERVICE_ROLE_KEY`, `LOVABLE_API_KEY`, `LLAMACLOUD_API_KEY`, `LLAMACLOUD_INDEX_IDS`(쉼표로 구분)입니다.

## 조직용 MCP 컨설팅과 구축

모던웹연구소는 러버블 솔루션 파트너(Lovable Solution Partner)입니다. 사내 문서나 업무 시스템을 AI 앱에 연결하려는 조직을 위해 이와 비슷한 MCP의 컨설팅과 구축을 제공합니다. 자세한 내용은 [서비스 안내](https://www.modernweblabs.com/ko/services/ai-engineering-consulting)에서 확인하거나 아래 문의처로 연락해 주세요.

## 라이선스

코드는 [MIT 라이선스](LICENSE)로 공개합니다. 다음은 MIT 라이선스에 포함되지 않습니다.

- 공공기관 안내서의 원문과 발췌. 각 문서의 이용 조건을 따릅니다.
- `data/`에 있는 문서 정보와 외부 사이트의 항목 이름
- 기관과 모던웹연구소의 이름과 로고

## 문의

오류나 보안 문제, 컨설팅 문의는 admin@bora.codes로 알려 주세요. 운영 코드를 먼저 고친 뒤 공개본을 다시 만들기 때문에 PR은 바로 병합하지 않습니다.
