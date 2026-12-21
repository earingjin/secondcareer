-- 조직 이름 변경: '세컨플래닝 시연용 조직' -> '세컨플래닝' (표시 이름만 변경, ID·관계 데이터는 그대로).
-- 적용 전 조회로 대상 행을 확인한다: select id, name from organizations where name = '세컨플래닝 시연용 조직';
update organizations
set name = '세컨플래닝'
where name = '세컨플래닝 시연용 조직';
