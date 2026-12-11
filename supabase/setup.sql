-- てらこのプロフィール：質問フォーム用の設定
-- Supabase の「SQL Editor」に全部貼り付けて「Run」を押すだけでOK。

-- 1) 質問をためる表
create table if not exists public.questions (
  id         bigint generated always as identity primary key,
  body       text        not null check (char_length(btrim(body)) between 1 and 300),
  created_at timestamptz not null default now(),
  sender     text        -- 送り主の目印（通信元をぼかした文字列。連投チェック用）
);

-- 2) 鍵をかける：だれでも「書く」だけOK、「読む・消す・直す」は誰にもさせない
--    （てらこさんは Supabase の管理画面 Table Editor から読める）
alter table public.questions enable row level security;
revoke all on public.questions from anon, authenticated;
grant insert (body) on public.questions to anon;

drop policy if exists "anyone can send a question" on public.questions;
create policy "anyone can send a question"
  on public.questions for insert to anon
  with check (true);

-- 3) いたずら対策：送る前に自動チェック
--    ・同じ人（同じ通信元）からは 10分に3通まで
--    ・ページ全体でも 10分に30通まで
--    ・URL入りはお断り
create or replace function public.questions_guard()
returns trigger
language plpgsql
security definer
set search_path = public
as $$
declare
  ip  text;
  tag text;
begin
  ip := btrim(split_part(coalesce(current_setting('request.headers', true)::json ->> 'x-forwarded-for', ''), ',', 1));
  if ip <> '' then
    tag := md5(ip || to_char(now(), 'YYYY-MM-DD'));  -- 日ごとに変わる目印。IPそのものは保存しない
  end if;
  new.sender := tag;
  new.created_at := now();

  if new.body ~* '(https?://|www\.)' then
    raise exception 'links are not allowed';
  end if;

  if tag is not null and (
       select count(*) from public.questions
       where sender = tag and created_at > now() - interval '10 minutes'
     ) >= 3 then
    raise exception 'too many questions from one sender';
  end if;

  if (select count(*) from public.questions
      where created_at > now() - interval '10 minutes') >= 30 then
    raise exception 'too many questions right now';
  end if;

  return new;
end;
$$;

revoke all on function public.questions_guard() from public, anon, authenticated;

drop trigger if exists questions_guard on public.questions;
create trigger questions_guard
  before insert on public.questions
  for each row execute function public.questions_guard();

create index if not exists questions_created_at_idx on public.questions (created_at desc);
create index if not exists questions_sender_idx on public.questions (sender, created_at desc);
