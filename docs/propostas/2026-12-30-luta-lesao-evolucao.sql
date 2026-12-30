-- PROPOSTA. NÃO APLICADA. Aguarda a aprovação do Caio.
-- Guarda no clube a lesão e o crescimento (futebol e luta) ganhos na partida em campo.
-- Só acrescenta colunas, uma tabela e duas funções. Não apaga nem altera dado existente.

-- 1. Luta por criatura. attr_* nulo = calculado pelos atributos atuais, como já é na partida.
alter table public.creatures
  add column if not exists fight_style text
    check (fight_style is null or fight_style in
      ('jiujitsu','wrestling','kungfu','muaythai','sumo','boxe','judo','karate','capoeira','taekwondo','kravmaga')),
  add column if not exists fight_xp integer not null default 0 check (fight_xp >= 0),
  -- gancho por brigar com o juiz, em partidas em campo que faltam cumprir
  add column if not exists suspension_matches_remaining integer not null default 0
    check (suspension_matches_remaining between 0 and 5);

-- 2. Registro de cada partida jogada: impede enviar o mesmo resultado duas vezes.
create table if not exists public.field_matches (
  id uuid primary key default gen_random_uuid(),
  trainer_id uuid not null references public.trainers(id) on delete cascade,
  started_at timestamptz not null default now(),
  finished_at timestamptz
);
create index if not exists field_matches_trainer_idx on public.field_matches (trainer_id, started_at desc);
alter table public.field_matches enable row level security;
create policy "ver as próprias partidas" on public.field_matches for select to authenticated
  using (exists (select 1 from public.trainers t where t.id = trainer_id and t.user_id = (select auth.uid())));
-- sem política de escrita: só as funções abaixo gravam.
revoke insert, update, delete on public.field_matches from anon, authenticated;

create or replace function public.start_field_match()
returns uuid language plpgsql security definer set search_path = '' as $$
declare v_trainer uuid; v_id uuid;
begin
  select id into v_trainer from public.trainers where user_id = auth.uid();
  if v_trainer is null then raise exception 'Treinador não encontrado'; end if;
  insert into public.field_matches (trainer_id) values (v_trainer) returning id into v_id;
  return v_id;
end $$;

-- p_players: [{ "id": uuid, "xp_football": int, "xp_fight": int, "injury": "leve"|"moderada"|"grave"|null,
--               "suspension": 0|4|5 }]
create or replace function public.finish_field_match(p_match uuid, p_players jsonb)
returns void language plpgsql security definer set search_path = '' as $$
declare v_match public.field_matches; v_trainer public.trainers; v_recent integer;
begin
  select t.* into v_trainer from public.trainers t where t.user_id = auth.uid();
  if v_trainer.id is null then raise exception 'Treinador não encontrado'; end if;
  select m.* into v_match from public.field_matches m
    where m.id = p_match and m.trainer_id = v_trainer.id for update;
  if v_match.id is null then raise exception 'Partida não encontrada'; end if;
  if v_match.finished_at is not null then raise exception 'Resultado já registrado'; end if;
  -- partida mais curta possível: 2 tempos de 2 minutos
  if now() - v_match.started_at < interval '4 minutes' then raise exception 'Partida curta demais'; end if;
  if jsonb_typeof(p_players) <> 'array' or jsonb_array_length(p_players) > 11 then
    raise exception 'Lista de jogadores inválida';
  end if;
  update public.field_matches set finished_at = now() where id = v_match.id;

  -- cada partida em campo cumpre um jogo do gancho de quem já estava suspenso
  update public.creatures c set suspension_matches_remaining = c.suspension_matches_remaining - 1
    where c.owner_trainer_id = v_trainer.id and c.owner_team_id = v_trainer.current_team_id
      and c.suspension_matches_remaining > 0;

  -- o resultado vem do navegador e pode ser forjado: por isso o teto por jogador e por dia
  select count(*) into v_recent from public.field_matches
    where trainer_id = v_trainer.id and finished_at > now() - interval '1 day';

  update public.creatures c set
    xp = c.xp + case when v_recent <= 10 then least(60, greatest(0, coalesce(p.xp_football, 0))) else 0 end,
    fight_xp = c.fight_xp + case when v_recent <= 10 then least(60, greatest(0, coalesce(p.xp_fight, 0))) else 0 end,
    injury_severity = case
      when p.injury is not null and (case p.injury when 'leve' then 1 else 2 end) > c.injury_matches_remaining
      then p.injury else c.injury_severity end,
    injury_matches_remaining = greatest(c.injury_matches_remaining,
      case p.injury when 'leve' then 1 when 'moderada' then 2 when 'grave' then 2 else 0 end),
    suspension_matches_remaining = greatest(c.suspension_matches_remaining,
      case when p.suspension in (4, 5) then p.suspension else 0 end)
  from (
    select distinct on (x.id) x.* from jsonb_to_recordset(p_players)
      as x(id uuid, xp_football integer, xp_fight integer, injury text, suspension integer)
    where x.injury is null or x.injury in ('leve','moderada','grave')
    order by x.id
  ) p
  where c.id = p.id
    and c.owner_trainer_id = v_trainer.id
    and c.owner_team_id = v_trainer.current_team_id
    and not c.retired;
end $$;

revoke execute on function public.start_field_match() from public, anon;
revoke execute on function public.finish_field_match(uuid, jsonb) from public, anon;
grant execute on function public.start_field_match() to authenticated;
grant execute on function public.finish_field_match(uuid, jsonb) to authenticated;

-- Pontos a decidir com o Caio:
--  a) Hoje a lesão só diminui em partida OFICIAL da liga. A partida em campo é treino, então não cura.
--  b) O Centro Médico reduz a duração nas partidas oficiais; aqui ainda não reduz.
--  c) Meias-estrelas (pending_half_stars) são calculadas no servidor do jogo ao somar xp: a gravação
--     deve passar por essa mesma conta, e não só por esta função, antes de ser ligada.

--  d) O gancho vale só para partidas em campo ou também para a liga? A proposta cobre só as partidas em campo.
--  e) Suspenso não pode ser escalado em campo; lesionado pode, a 50%.
--  f) Compra do chute de fogo com gemas: fora desta proposta. Virá em outra, depois do ok nesta.
