/* =========================================================
   안심핑 v6.4 서비스 워커
   - 앱 껍데기(HTML·CSS·JS·아이콘)를 캐시해 지하·비행기 모드에서도 열립니다
   - Supabase 등 다른 사이트 요청은 건드리지 않습니다
   - v5.0: 웹 푸시(push)를 받아 잠금 화면에 표시하고, 누르면 그 방을 엽니다
   - v5.1: 먹은 약 사진 기능
   - v5.2: Pretendard·모던 디자인 리뉴얼, ntfy 카드 접기 (정적 자원 v=69)
   - v5.3: 아이폰·안드로이드 푸시 설정 그림 가이드 (정적 자원 v=70)
   - v5.5: 푸시 구독 저장·리마인드 판정·44px 터치 (정적 자원 v=72)
   - v5.6: 3모드×5회+ 정밀 점검 — 42px 터치·요약서 작은 글씨·긴 이름 두 줄·가로 페이드 (정적 자원 v=73, 캐시 ansim-v56-1)
   - v5.7: 실기기 피드백 4종 — 스스로 관리 약 사진 스위치 수정, ntfy 제거·'무료' 문구 정리, 백업 버튼 한글화, 복약 주의사항 (정적 자원 v=74, 캐시 ansim-v57-1)
   - v5.8: 실서버 종단 검증·복약 안전 문구(놓친 약 몰아 먹지 않기)·새 방 상태 칩·푸시 테스트 판정·CSP (정적 자원 v=75, 캐시 ansim-v58-1)
   - v5.9: 복약 안전·알림·접근성 80+ 업데이트, 받은 알림을 앱 이력으로 전달 (정적 자원 v=76, 캐시 ansim-v59-1)
   - v5.9.1: 조용한 시간에도 어르신 폰 약 알람은 울림 · 초대 링크 기한이 실제로 걸리게 수정 (정적 자원 v=77, 캐시 ansim-v591-1)
   - v6.0: 처방 종료 확인 · 알림 단계(요양보호사→자녀) · 안부 확인 · 밤사이 요약 · 자랑 카드 · 기기 안내 · 보기 전용 · CSP 강화 (정적 자원 v=80, 캐시 ansim-v60-1)
   - v6.1: v6.0 검토 — 안드로이드 앱 안 알람·후속 알람·보기 전용 링크·NFC·밤사이 요약 판정·인쇄 키트 열쇠 분리 등 (정적 자원 v=81, 캐시 ansim-v61-1)
   - v6.2: 작심 교차 검토·2차 점검 — 표 직접 쓰기 경로 제거, 클릭재킹 방지, 최소 13px, 보기 전용 새 기기 잠김, 접근성·문구 (정적 자원 v=82, 캐시 ansim-v62-1)
   - v6.3: 출시 직전 — 거절 기록 분리, 약국 열쇠 소거, 방 대상 확인, 보기 열쇠(서버 차단), 입원·외박, 다크 모드 대비, 외부 글꼴 제거 (정적 자원 v=85, 캐시 ansim-v63-1)
   - v6.4: 1:1 오류 문의(사진 2장, 30일 자동 삭제) · 처리방침 정리 (정적 자원 v=86, 캐시 ansim-v64-1)
   - v6.5: 3허브×10회 점검·1:1 문의·관리자 보안·작심/트래블콘솔 교차 피드백 반영 (정적 자원 v=87, 캐시 ansim-v65-1)
   - v6.5.1: 출시 마감 — 다크 모드 시트(복구 안내·공유·처방 변경·근무 일지·약 사진) 글씨 대비, '아주 크게' 일정 배지 잘림·가로 넘침 (정적 자원 v=88, 캐시 ansim-v651-1)
   - v6.5.2: 다크 모드 '시간 지남' 글씨 대비 · 화면 감사 시각 고정 (정적 자원 v=89, 캐시 ansim-v652-1)
   - v6.5.3: 작심 체험 피드백 6개 — 어르신 약 시각 줄바꿈·'못 먹었어요' 안내·자랑 버튼, 자녀 '안 드신 약' 맨 위·확인만 안내·'약 챙긴 비율' (정적 자원 v=90, 캐시 ansim-v653-1)
   - v6.5.4: 작심 실기기 점검 — 요약서·통계 숫자 일치, 새 방 '소식 없음' 오탐, 복구 코드 반복 노출, 늦은 기록 표시, 일정 안내 문구, 이름 줄바꿈 · 트래블콘솔 체험 — 요양보호사 시간 전 칸 확인, 어르신 설정 스위치 즉시 반영, 혈압 범위 안내, 빈 일정 막기 (정적 자원 v=91, 캐시 ansim-v654-1)
   - v6.6: 앱 안 확인창(카톡 브라우저 confirm 대체)·방 등록 실패 경고와 다시 시도·요양보호사 화면 중복 정리·'요양보호사 없이 써요' 스위치·새 방 혈압·혈당 질문·설정 줄 전체 탭·보조 글씨 14px·보기 전용 링크 전송 생략·약국 폼 빈 칸 이동 (정적 자원 v=92, 캐시 ansim-v66-1)
   - v6.7: 공유 장치 — 보기 전용 화면 꼬리말 '우리 부모님도'·요양보호사 설정 '다른 어르신 댁에도'(숨기기 가능, 어르신 화면 없음)·유입은 익명 집계로 관리자 화면에서만, '소개한 곳'을 화면·방 기록에서 뺌 · Pretendard 글꼴 직접 호스팅(fonts/, 런타임 캐시)·긴 설명 30곳 줄이기 (정적 자원 v=93, 캐시 ansim-v67-1)
   - v6.8: 홈 화면 추가 띠 — 설치 안 한 폰 맨 아래 고정, 아이폰은 '추가해야 알림이 와요'·안드로이드는 [추가]로 설치 창, ✕는 14일 숨김, 어르신 화면·데모·카톡 안 브라우저·PC 제외 (정적 자원 v=101, 캐시 ansim-v68-1)
   - v6.8.1: 설정 → 이 기기 맨 위에 '📲 홈 화면에 추가' 줄 — 띠를 닫았어도 언제든 설치, 설치하면 사라짐 · 안드로이드 [설치] 후 실제 설치 완료 신호가 올 때만 '설치됨'으로 기억(설치 실패 시 띠·줄 다시 보임) (정적 자원 v=102, 캐시 ansim-v681-1)
   - v6.8.2: 첫 방 3단계의 '내 폰 홈 화면에 추가'가 [방법 보기]만 눌러도 '추가했어요'로 체크되던 결함 — 실제 설치(아이콘으로 열기·설치 완료 신호)일 때만 체크, 안드로이드는 [방법 보기]에서 바로 설치 창 (정적 자원 v=103, 캐시 ansim-v682-1)
   - v6.8.3: 실전 매트릭스(느린 폰) — 방 등록 전 링크 보내기·복사를 막고 '등록 중' 안내, 링크로 연 폰의 '방을 찾지 못했어요'는 12초마다 자동 재확인, 등록 실패 잠김 방지, 하루를 서울 시간으로 (정적 자원 v=104, 캐시 ansim-v683-1)
   - v6.9.0: 부모님 약 목록 — 받은 병원·일반약·먹는 때, 진료 요약서 병원별 정리, 다른 가족 폰에 '약 목록이 바뀌었어요', 냉장고 시간표, 진료 때 물어볼 질문, 10가지 이상이면 다제약물 관리사업 안내 (정적 자원 v=105, 캐시 ansim-v690-1)
   - v6.9.1: 약사 확인 반영 — 약국에서 산 일반약(영양제·파스·소화제·감기약)은 심평원 조제 내역에 나오지 않는다고 분명히 안내, 분류에 영양제·파스·소화제 추가 (정적 자원 v=106, 캐시 ansim-v691-1)
   - v6.9.2: 14px 미만으로 남아 있던 보조 글씨 정리 — 약 목록 '최근 바뀐 약'의 역할 표시(11.7px), 안부 알림 설명(13.5px)을 14px로 (정적 자원 v=107, 캐시 ansim-v692-1)
   - v6.9.3: 심평원 '내가 먹는 약! 한눈에' 엑셀·CSV 불러오기 — 헤더 자동 탐지·유연한 열 맞춤, 미리보기 체크리스트·이미 있는 약 빼기, 비밀번호(생년월일 8자리) 안내, 파일은 폰 안에서만 읽음 (정적 자원 v=109, 캐시 ansim-v693-2)
   - v6.9.4: 실기기(BrowserStack) — 요양보호사·보기 링크로 먼저 연 폰에서 가족 링크를 열면 '링크 만료'로 잠기던 문제 수정(서버가 열쇠를 확인하면 기기 기록을 비우고 가족 권한으로 다시 받음) (정적 자원 v=110, 캐시 ansim-v694-1)
   - v7.0.1: 동의를 사람별로 — 방 주인 한 장 카드(자세히 접기), 요양보호사 첫 체크 때 시트, 어르신 본인 큰 글씨 한 문장(혼자 볼래요 → 가족 화면 '다시 여쭤봐 주세요' 띠), 보기 전용은 아래 띠 · 동의한 사람(by) 기록 · 처리방침 2026-12-11 (정적 자원 v=112, 캐시 ansim-v701-1)
   - v7.0.2: 390px 킬러 테스트 반영 — 첫 화면은 [요양보호사에게 보내기] 한 장(가족 링크 QR은 설정 → 가족 링크 백업), 배너 겹침 정리, 요양보호사 첫 체크는 한 줄 안내 후 바로 기록, 성함 자동 저장, 식사 3지선다(빈속 기록), 보기 링크 끊김 문구, 받은 사람 명부, 설정 고급 접기 (정적 자원 v=113, 캐시 ansim-v702-1)
   - v7.0.4: 벤치마크 제안 1 — 자녀 화면 '오늘 정규 복약'에서 지난 복약 시간인데 체크가 없는 칸만 붉은 '기록 없음' 배지·붉은 시각('08:00 · 2시간 지남')으로(아직 오지 않은 시간은 '예정' 그대로) · 자녀 화면 맨 위 '🌙 오늘 밤 당번' 한 줄(사람 명부·요양보호사 성함을 후보로 날짜마다 돌아가고 [바꾸기]로 이 폰에서 전환 — 서버·스키마 변경 없음, 어르신·요양보호사·보기 전용 화면은 그대로) (정적 자원 v=116, 캐시 ansim-v704-1)
   - v7.0.3: 글씨 200% 화면 깨짐 정리(요양보호사 첫 화면은 카톡 띠 + 한 줄 안내만), 이른 복용은 [맞아요, 기록] 한 번으로 기록·'이른 복용' 표시, 같은 칸 빠른 3연타 막기, 빈속 표시, 가족 초대장(/invite/ 미리보기), 무료·유료(예정) 경계 문구 (정적 자원 v=115, 캐시 ansim-v703-2) · 출시 전 점검: 일시적 서버 오류(5xx·429·408)는 거절 대신 다시 보내기
   - v7.0.6: 한 줄 후기 — 첫 화면 후기 벽(승인된 공개 후기 최대 3장, 0건이면 정직한 빈 상태), 후기 모달(별점·한 줄·역할·공개 동의·비공개 아쉬운 점), 첫 복약 확인 직후 1회 부탁, 통합 관리자 '한 줄 후기 승인' 탭 (정적 자원 v=118, 캐시 ansim-v706-1)
   - v7.1.0: 재평가 지적 반영 — 데모 방 저장 키를 ansim:demo-local:v710 으로 올려 예전 브라우저에 남은 시각 뒤집힌 데모 기록을 비우고 오늘 기준으로 다시 시드(지금보다 뒤 시각 기록은 넣지 않음, 저녁 09/60·취침전 10/60까지 07→08→09→10) · 아직 기록이 없는 오늘 칸에 예정 약포지 번호 표시(자녀 배지·요양보호사 타일, 내일 첫 약포지 계산과 같은 규칙) · 데모 방은 '마지막으로 열었던 방'으로 기억하지 않아 첫 방문 화면이 체험 버튼 그대로 · 처리방침 ⑤ '요금 안내에 따른 범위' 모호 문장 정리 · 도움말 요금 안내 문장 명확화 (정적 자원 v=122, 캐시 ansim-v710-1)
   - v7.1.0-2: 요금 안내 문구 — '지금은 모든 기능이 무료예요' · 유료 기능은 시작 30일 전에 먼저 알림 · 지금 쓰는 방 1개와 모든 기능은 계속 무료 (앱 정보·도움말, 정적 자원 v=123, 캐시 ansim-v710-2)
   - v7.1.0-3: 첫 화면 '가입 없이 체험해 보기' 버튼 배경을 진한 초록으로 — 흰 글씨 대비 3.77:1 → 4.5:1 이상 (정적 자원 v=124, 캐시 ansim-v710-3)
   - v7.1.1: 한 줄 후기 '내가 남긴 후기 · 확인 중' — 후기를 보낸 이 기기에만 승인 전 미리보기 카드(별점·한 줄·역할), 공개 목록에 올라오면 자동으로 중복 제거 (정적 자원 v=125, 캐시 ansim-v711-1)
   - v7.1.2: 한 줄 후기 내 카드 — 공개 동의 '아니요, 참고만 해주세요'로 보낸 후기는 '내가 남긴 후기 · 전달완료' · '후기는 공개되지 않아요'로 표시, 저장값에 공개 동의(consent '1'/'0')를 함께 기억(예전 값은 공개 동의로 유지) (정적 자원 v=126, 캐시 ansim-v712-1)
   - v7.1.3: 첫 화면 스크롤 줄이기 — 보호자 안내 · 복구 코드·약국용 · 한 줄 후기를 접기 3개로(큰 버튼·어르신 안내 한 줄은 그대로 위에), 남아 있던 14px 미만 글씨(복구 코드 설명·체험 안내·저장된 방 제목·접기 표시)를 14px로 (정적 자원 v=127, 캐시 ansim-v713-1)
   - v7.1.4: 출시 전 작은 다듬기 — 첫 화면 접기 '펼치기 ▾' 표시 16px 굵게·초록 바탕, 면책 안내('진단·처방을 대신하지 않습니다')를 큰 버튼 아래 진한 글씨 띠로 이동, 후기 제목 '써보신 분 후기' (정적 자원 v=128, 캐시 ansim-v714-1)
   - v7.1.5: CI가 저녁 시간(오늘 약을 다 챙긴 뒤)에만 잡은 작은 글씨 수정 — 요양보호사·가족 화면 "오늘 약 모두 챙겼어요" 카드의 안내 13px·「한 줄 남기기」 버튼 13.5px를 14px로. 검사는 시계를 21:30으로 맞춰 낮에도 재현 (정적 자원 v=129, 캐시 ansim-v715-1)
   - v7.1.6: 카톡 공유 글에 「안심핑」이 두 번 나오던 것 — 공유 본문에 이미 안심핑이 있으면 공유 창 제목을 빼서(카톡은 제목과 본문을 이어 붙임) 한 번만 (정적 자원 v=130, 캐시 ansim-v716-1)
   - v7.2.0: 보호자(방 소유자) 로그인 — 카카오 기본(Supabase Auth PKCE, /auth/callback.html) + 이메일 보조, 로그인한 소유자·멤버는 RPC 에 사용자 JWT 를 실어 서버 ansim_role 이 family 로 인식(RLS 로 자기 방만 조회), 기존 초대 링크·QR·PIN·푸시는 그대로 · 내 방 목록·기존 방 [내 계정에 연결]·회원탈퇴 · 카톡 인앱에서 브라우저로 열기 · ?ref= blog·qr 집계 · 첫 화면 문구 교체 (정적 자원 v=131, 캐시 ansim-v720-1)
   - v7.2.1: 체험 방(pouchdemo77) 기록 시각이 시간대가 한국이 아닌 폰에서 9시간 밀려 보이던 것(아침 17:10·저녁 04:10) — 체험 기록을 서울 시각으로 한 번만 계산
   - v7.2.2: 닷뚜기 교정 카피안 패치 — 보기 전용 링크 서버 거절 문구 통일(FAQ·처방침), 근무 일지 '센터 공유용'·보조 기록 고시, 7일 체크율 분모 통일(도래한 예정만·아직 예정 미포함), 알림 기대관리 문구, 첫 화면 무료 범위·설정 적용 범위 라벨 (정적 자원 v=133, 캐시 ansim-v722-1)
   - v7.2.4: 폴드7 최종 감사 P1·P2 — ① 요양보호사 화면 녹색 약포지 카드가 첫 약 시각(예: 새벽 2시·아침 8시) 전에도 '지금 드실 약포지'로 보이던 것을, 약 드실 시간대(칸 시각 30분 전)가 아니거나 지금 드실 약이 없으면 '다음 약포지'로 안내하고 다음 약 시각(아침 08:00 등)을 제목 옆에 표시. 오늘 약을 다 기록하면 종전처럼 '내일 첫 약포지'. ② 어르신 화면 첫 약 전 '다음 약포지' 회색 글씨(opacity .55 → 2.3:1)를 opacity 1·muted 색으로 올려 대비 4.5:1 이상. ③ 체험 화면 역할 전환 '요양보호사' 버튼이 360·390·펼친 화면에서 두 줄로 끊기던 것을 한 줄 고정(white-space:nowrap·여백/간격 조정). 복용 기록·이른 복용 확인 동작은 그대로 (정적 자원 v=135, 캐시 ansim-v724-1)
   - v7.2.3: 닷뚜기 재검수 P1 — 첫 화면 「보호자 로그인은 선택입니다」와 FAQ 「새 방을 만들 때는 보호자 로그인이 필요합니다」의 모순을 FAQ 기준으로 통일. 첫 화면 무료 한 줄을 「가입 없이 체험하거나 기존 초대 링크를 이용할 수 있어요. 보호자가 새 방을 만들 때는 로그인이 필요합니다.」로 바꾸고, 「보호자 로그인 (선택)」 버튼·메타 설명·처리방침 문구도 같은 뜻으로 정리 (정적 자원 v=134, 캐시 ansim-v723-1)
   - v7.0.9: 익명화 — 약국 이름 입력 예시와 처리방침·문서의 운영자 실명을 활동명(밍기적약사) 기준으로 바꿈(기능·데이터 변화 없음) (정적 자원 v=121, 캐시 ansim-v709-1)
   - v7.0.8: PDF 분석표 반영 — 부작용 신고 번호를 한국의약품안전관리원 1644-6223·14-3330 으로 · '내일 첫 약' 약포지 번호가 오늘 남은 포를 건너뛰지 않게(자녀·요양보호사 약포지 카드 포함) · 데모 방을 날마다 다시 시드하고 지난 시각 칸만 복용 완료로 · 첫 방문 기기의 '가입 없이 체험해 보기' 큰 버튼 · 사라진 방 주소로 메인 버튼이 오류 화면으로 가던 것 · 도움말 요금 표 '무료: 방 1개' 통일 (정적 자원 v=120, 캐시 ansim-v708-1)
   - v7.0.7: 지금 시각 기준 다음 복용 약 우선 노출 — 자녀·요양보호사 화면의 복약 목록(칸)에서 아직 안 드신 가장 가까운 시간대를 맨 위로(타일에 '지금 약/다음 약'), 이미 기록한 약은 아래로. 아직 안 드신 '지난' 약이 있으면 순서를 바꾸지 않음(그 칸이 먼저·붉은 '기록 없음'). 지난 날짜는 시간 순서 그대로 (정적 자원 v=119, 캐시 ansim-v707-1)
   - v7.0.5: 새 방 간편 설정 마법사(복약 횟수·시간 → 주 체크 담당 → 공유) · 공유 창 알림 조건·링크 보안 안내 · 첫 화면 알림 설정 한 줄 (정적 자원 v=117, 캐시 ansim-v705-1)
   - v7.0a: 요양보호사 타일 '눌러서 체크' 라벨·첫 1회 안내, 보기 전용 링크 끊고 새로 만들기(예전 보기 링크 서버 거절), 인쇄 키트·사이트맵 버전 정합 (정적 자원 v=111, 캐시 ansim-v700-1)
   - v6.7.7: 거절된 열쇠로 pull 을 반복하지 않음(401 반복) (정적 자원 v=100, 캐시 ansim-v677-1)
   - v6.7.6: 서버에 없는 방 주소에서 동의·열람 기록이 쌓여도 '방을 찾지 못했어요' 안내 유지 · 발송 기록 401 제거 (정적 자원 v=99, 캐시 ansim-v676-1)
   - v6.7.5: 잘못된 열쇠로 401 pull 을 받지 않고 바로 '링크 만료' 안내로 (정적 자원 v=98, 캐시 ansim-v675-1)
   - v6.7.4: 14px 미만 보조 글씨 정리(공유·동의·문의·알림 그림·인수인계·온보딩) · 처리방침·도움말 초록 버튼 대비 4.5:1 · 열쇠 없는 방 주소는 '방을 찾지 못했어요' 안내 (정적 자원 v=97, 캐시 ansim-v674-1)
   - v6.7.3: 바로 저장되는 '혈압·혈당 일지' 스위치를 켠 뒤 다른 탭으로 가면 '저장하지 않은 변경' 확인창이 뜬던 것 · 지워진 방 주소에서 401 요청 제거 (정적 자원 v=96, 캐시 ansim-v673-1)
   - v6.7.2: 보기 전용 새 기기에 뜨던 '가족에게 전달 안 된 기록' 오탐(서버가 받지 않는 동의·열람 기록) · 새 방 등록 전 401 요청 2건 제거 · 처리방침 표기 v6.7.2 (정적 자원 v=95, 캐시 ansim-v672-1)
   - v6.7.1: 방 등록 실패를 성공으로 세지 않던 결함(빨간 경고·[다시 등록하기]가 안 뜨던 것) · 자녀·요양보호사 화면에 남은 13~13.5px 글씨를 14px로 · 복구 코드 [닫기] 한 번에 접힌 한 줄 · '혼자 써요'에서 기존 요양보호사 링크를 끊는 버튼(확인창 포함) (정적 자원 v=94, 캐시 ansim-v671-1)
   - v5.4: 카메라에서 돌아올 때 사진이 끊기지 않게 (화면 밖 고정 입력칸, 정적 자원 v=71)
   - v5.5: 푸시 구독 저장 매개변수(p_p256dh)·설정 저장 바·전수 점검 반영 (정적 자원 v=72)
   - 새 버전을 배포하면 CACHE 이름을 올려 예전 캐시를 지웁니다
   ========================================================= */
var CACHE = 'ansim-v724-1';
var ASSETS = [
  './',
  './index.html',
  './app.js?v=135',
  './style.css?v=135',
  './manifest.webmanifest',
  './privacy.html',
  './help.html',
  './boot.js?v=135',
  './print-kit.html',
  './print-kit.js?v=135',
  './invite/',
  './invite/go.js',
  './icon-192.png',
  './icon-512.png',
  './icon-512-maskable.png'
];

self.addEventListener('install', function (e) {
  self.skipWaiting();
  e.waitUntil(
    caches.open(CACHE).then(function (c) {
      return c.addAll(ASSETS).catch(function () {
        /* 일부 파일이 없어도 설치는 계속합니다 */
        return Promise.all(ASSETS.map(function (u) {
          return c.add(u).catch(function () {});
        }));
      });
    })
  );
});

self.addEventListener('activate', function (e) {
  e.waitUntil(
    caches.keys().then(function (keys) {
      return Promise.all(keys.filter(function (k) { return k !== CACHE; })
        .map(function (k) { return caches.delete(k); }));
    }).then(function () { return self.clients.claim(); })
  );
});

self.addEventListener('message', function (e) {
  if (e.data === 'ansim:skip-waiting') self.skipWaiting();
});

/* ---------------- v5.0 웹 푸시 ----------------
   서버(Edge Function)가 보낸 JSON {title, body, url, tag} 을 잠금 화면에 띄웁니다.
   payload 가 없거나 깨져도 빈 알림을 띄우지 않고 안내 문구로 대신합니다. */
self.addEventListener('push', function (e) {
  var d = {};
  try { d = e.data ? e.data.json() : {}; } catch (err) {
    try { d = { body: e.data ? e.data.text() : '' }; } catch (err2) { d = {}; }
  }
  if (!d || typeof d !== 'object') d = {};
  var title = String(d.title || '🔔 안심핑 알림').slice(0, 80);
  var body = String(d.body || '새 소식이 있어요. 앱을 열어 확인해 주세요.').slice(0, 180);
  var url = String(d.url || './');
  var tag = String(d.tag || 'ansim-notice');
  e.waitUntil(Promise.all([
    self.registration.showNotification(title, {
      body: body,
      icon: 'icon-192.png',
      badge: 'icon-192.png',
      tag: tag,
      renotify: true,
      vibrate: [80, 40, 80],
      lang: 'ko',
      data: { url: url }
    }).catch(function () {
      /* 아이콘을 못 읽는 등으로 실패하면 아이콘 없이 한 번 더 */
      return self.registration.showNotification(title, { body: body, data: { url: url } });
    }),
    /* v5.9 열려 있는 앱 화면에 '받은 알림'을 알려 이력으로 남깁니다 (실패해도 알림은 그대로) */
    self.clients.matchAll({ type: 'window', includeUncontrolled: true }).then(function (wins) {
      wins.forEach(function (w) {
        try { w.postMessage({ type: 'ansim:push', title: title, body: body, at: Date.now() }); } catch (err) {}
      });
    }).catch(function () {})
  ]));
});

/* 알림을 누르면 안심핑 탭을 찾아 그 방으로 보냅니다.
   열려 있는 탭이 없으면 새 창으로 엽니다. (방 열쇠는 그 기기 저장소에 있어요) */
self.addEventListener('notificationclick', function (e) {
  e.notification.close();
  var target = (e.notification.data && e.notification.data.url) || './';
  var abs;
  /* 앱 껍데기 기준으로 주소를 만듭니다 (sw.js 기준이면 sw.js?room=… 이 됩니다) */
  try { abs = new URL(target, self.registration.scope).href; } catch (err) { abs = self.location.origin + '/'; }
  /* v6.5 자녀 T104 알림 속 주소가 다른 사이트면 열지 않고 앱 첫 화면으로 */
  try { if (new URL(abs).origin !== self.location.origin) abs = self.registration.scope; } catch (err) { abs = self.registration.scope; }
  /* v6.1 앱 안 알람(열어 둔 탭에서 울린 것)은 새로 불러오지 않고 그 탭만 앞으로 */
  var onlyFocus = !!(e.notification.data && e.notification.data.focus);
  e.waitUntil(
    self.clients.matchAll({ type: 'window', includeUncontrolled: true }).then(function (wins) {
      var i, w;
      for (i = 0; i < wins.length; i++) {
        w = wins[i];
        try {
          if (new URL(w.url).origin !== self.location.origin) continue;
          if (onlyFocus && w.focus) return w.focus();
          if (w.navigate) {
            return w.navigate(abs).then(function (c) {
              return (c && c.focus) ? c.focus() : (w.focus ? w.focus() : null);
            }).catch(function () { return w.focus ? w.focus() : null; });
          }
          return w.focus ? w.focus() : null;
        } catch (err) {}
      }
      if (self.clients.openWindow) return self.clients.openWindow(abs);
    })
  );
});

/* 화면 이동은 앱 껍데기로 대체합니다. 단 help·privacy 처럼 따로 캐시한 페이지는
   그 페이지를 먼저 찾습니다(오프라인에서 FAQ를 열었는데 앱이 나오던 문제). */
function shellFor(req) {
  var url;
  try { url = new URL(req.url); } catch (e) { return caches.match('./index.html'); }
  var p = url.pathname || '/';
  var isAppShell = /\/$/.test(p) || /\/index\.html$/.test(p);
  /* v7.0.3 초대장(/invite/?room=…#k=)은 앱 껍데기로 바꾸면 상대 경로가 깨져서, 캐시한 초대장(쿼리 무시)을 줍니다 */
  if (/\/invite\/(index\.html)?$/.test(p)) {
    return caches.match('./invite/').then(function (iv) { return iv || caches.match('./index.html'); });
  }
  return caches.match(req).then(function (hit) {
    if (hit) return hit;
    return isAppShell ? caches.match('./index.html') : caches.match('./');
  });
}

self.addEventListener('fetch', function (e) {
  var req = e.request;
  if (req.method !== 'GET') return;

  var url;
  try { url = new URL(req.url); } catch (err) { return; }
  if (url.origin !== location.origin) return;   /* Supabase·ntfy는 캐시하지 않음 */
  if (url.pathname.indexOf('/rest/') >= 0 || url.pathname.indexOf('/rpc/') >= 0) return;
  /* v7.2 로그인 콜백·인증 페이지(/auth/…)는 캐시하지 않습니다 — 내비게이션은 네트워크로만 */
  if (url.pathname.indexOf('/auth/') >= 0) return;
  if (/\/admin(\.html|\.js)?$/.test(url.pathname)) return;   /* v6.5 관리자 화면은 캐시하지 않음 */

  /* 화면 이동: 네트워크 우선 → 실패하면 그 주소의 캐시 → 앱 껍데기.
     방 주소(?room=…#k=)는 캐시에 쌓지 않습니다(열쇠가 캐시 키에 남지 않게). */
  if (req.mode === 'navigate') {
    /* v7.0.3 출시 전 점검(트래블콘솔 교차 확인) — 서버가 500·502·503·408·429를 주면 fetch 는 '성공'으로 끝나서
       저장해 둔 앱 대신 오류 페이지가 떴습니다(앱이 아예 안 열림). 일시적 오류는 캐시한 앱을 먼저 보여 주고,
       캐시가 없을 때만 서버 응답을 그대로 돌려줍니다. 정상일 때 네트워크 우선은 그대로입니다. */
    e.respondWith(
      fetch(req).then(function (res) {
        if (res && (res.status >= 500 || res.status === 408 || res.status === 429)) {
          return shellFor(req).then(function (c) { return c || res; });
        }
        return res;
      }).catch(function () { return shellFor(req); })
    );
    return;
  }

  /* 정적 자원: 캐시 우선 + 뒤에서 갱신 */
  e.respondWith(
    caches.match(req).then(function (hit) {
      var net = fetch(req).then(function (res) {
        if (res && res.ok) {
          var cl = res.clone();
          caches.open(CACHE).then(function (c) { return c.put(req, cl); }).catch(function () {});
        }
        return res;
      }).catch(function () { return hit; });
      return hit || net;
    })
  );
});
