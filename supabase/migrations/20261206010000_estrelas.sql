-- Avaliação em estrelas (1 a 5), como em apps de transporte. As notas antigas (0–10) foram convertidas.
-- Para não mexer em todas as funções, a coluna "nps" que elas devolvem passa a ser a MÉDIA DE ESTRELAS × 10
-- (ex.: 47 = 4,7 estrelas). O app divide por 10 para exibir.
alter table public.van_reviews drop constraint van_reviews_score_check;
update public.van_reviews set score = case when score >= 9 then 5 when score >= 7 then 4 when score >= 5 then 3 when score >= 3 then 2 else 1 end;
alter table public.van_reviews add constraint van_reviews_score_check check (score between 1 and 5);

create or replace function private.route_nps(rid uuid, out nps int, out n int)
language sql stable security definer set search_path = '' as $$
  select round(avg(score) * 10)::int, count(*)::int
  from public.van_reviews where route_id = rid and month >= (private.current_month() - interval '2 months')
$$;

create or replace function private.company_nps(cid uuid, out nps int, out n int)
language sql stable security definer set search_path = '' as $$
  select round(avg(score) * 10)::int, count(*)::int
  from public.van_reviews where company_id = cid and month >= (private.current_month() - interval '2 months')
$$;

create or replace function public.submit_review(p_student uuid, p_score int, p_comment text default null)
returns void language plpgsql volatile security definer set search_path = '' as $$
declare st record;
begin
  if not private.is_student_guardian(p_student) then raise exception 'Sem permissão'; end if;
  if p_score is null or p_score not between 1 and 5 then raise exception 'Escolha de 1 a 5 estrelas'; end if;
  select s.route_id, s.company_id into st from public.students s where s.id = p_student;
  if st.route_id is null then raise exception 'Aluno sem van'; end if;
  insert into public.van_reviews (route_id, company_id, student_id, guardian_email, month, score, comment)
  values (st.route_id, st.company_id, p_student, public.my_email(), private.current_month(), p_score, nullif(left(trim(p_comment), 1000), ''))
  on conflict (route_id, guardian_email, month)
  do update set score = excluded.score, comment = excluded.comment, student_id = excluded.student_id, updated_at = now();
end $$;
