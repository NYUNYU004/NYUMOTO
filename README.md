# NYU MOTO

글로벌 및 국내 모터사이클 공식 소식을 모아 보여주는 한국어 뉴스 사이트입니다. 정적 HTML·CSS·JavaScript를 GitHub Pages에 배포하고 Python 수집기를 GitHub Actions에서 실행합니다.

## 실행

저장소 루트에서 `python -m http.server 8000 --directory site`를 실행하고 `http://localhost:8000`을 엽니다. 수집은 `python -m pip install -r requirements.txt` 설치 후 `python scripts/collect.py`로 실행합니다. 초기 JSON은 원문에서 확인한 편집 데이터이며 자동 수집이 확인되기 전에는 갱신 시각을 비워 둡니다.

## 자동화 및 비용

1. 공개 저장소의 **Settings → Pages → Source → GitHub Actions**를 선택합니다.
2. **Actions → Collect and publish NYU MOTO → Run workflow**로 즉시 확인할 수 있습니다.
3. 예약은 10분 간격입니다. GitHub 예약 지연과 출처별 응답에 따라 실제 공개 시점이 달라집니다. 전문 매체는 60분, 영상 통계는 30분 간격을 목표로 합니다. 제한 응답에는 최대 한 시간의 재요청 간격을 적용합니다.
4. 동작이 확인된 수집 결과와 요청 예산을 별도 `feed-state` 브랜치에 보관합니다. 배포에는 `site/`만 포함합니다. 공개 저장소와 표준 Linux 호스팅 러너 조건에서 유료 기능을 사용하지 않도록 구성했습니다.
5. 영상 통계와 재생 길이는 선택 사항입니다. YouTube Data API v3의 무료 할당량을 사용할 경우 제한된 API 키를 GitHub Actions 저장소 Secret `YOUTUBE_API_KEY`로 추가합니다. 기본 영상 수집은 키 없이 공개 공식 채널 피드를 사용합니다. 통계용 API 호출은 한 번에 최대 50개씩, 30분마다 최대 2회로 제한합니다. 조회수·좋아요·댓글은 YouTube가 제공한 원시 통계를 표시하며, 저장소 커밋에 통계 기록을 남기지 않습니다. YouTube API 기본 정책을 따라 시간당 조회수와 증가량을 계산하지 않습니다.
6. 영문 제목과 허용된 짧은 설명은 MyMemory의 공개 번역 API를 사용합니다. 운영 코드에서 하루 최대 3,500바이트와 실행당 8건으로 제한하고 요청을 제한받으면 다음 날 재개합니다. 원문 제목과 URL은 항상 표시할 수 있고 번역 전에는 번역 대기 상태가 나타납니다. 자동 번역은 원문의 전문 용어와 언어 맥락을 검토한 편집 번역과 다를 수 있습니다.

## 관리

| 경로 | 내용 |
|---|---|
| `config/sources.json` | 출처, 지역, 브랜드, 항목 패턴, 확인 주기 |
| `config/seed.json` | 원문을 확인한 초기 콘텐츠와 편집 요약 |
| `scripts/collect.py` | 수집, 요청 제한, 중복 제거, 번역, 영상 통계 및 내보내기 |
| `site/assets/style.css` | 디자인 토큰, 반응형 레이아웃 |
| `site/assets/app.js` | 홈, 브랜드, 최신, 검색, 저장, 상세, 설정 |
| `.github/workflows/publish.yml` | 예약·수동 수집과 배포 |
 
자동 수집에는 RSS와 Atom을 우선합니다. HTML 출처는 공개 게시물 제목, 링크와 게시일을 대상으로 하며 요청 전 robots.txt를 확인합니다. 접근 제한 시 기존 피드를 보존합니다. 공개 글의 전문이나 이용권을 확인할 수 없는 기사 이미지는 등록하지 않습니다. SNS와 제품 변경 감지는 내 메뉴에 현재 연결 상태를 표시합니다. 제품 변경 규칙은 모델·필드·측정 단위와 과거 값 및 현재 값이 검증될 때 활성화할 수 있습니다. 영상은 사용자가 상세 화면에서 재생을 선택할 때 YouTube 플레이어를 불러옵니다.
