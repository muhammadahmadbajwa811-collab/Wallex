-- V3: Goals + financial tasks/reminders
-- Run in Supabase SQL Editor after schema_v2 / schema_v2_fix

create table if not exists public.goals (
  id uuid primary key default gen_random_uuid(),
  user_id uuid not null references auth.users (id) on delete cascade,
  title text not null,
  target_amount numeric(14, 2) not null check (target_amount > 0),
  saved_amount numeric(14, 2) not null default 0 check (saved_amount >= 0),
  deadline date,
  note text,
  status text not null default 'open' check (status in ('open', 'done')),
  created_at timestamptz not null default timezone('utc', now())
);

create index if not exists goals_user_id_idx on public.goals (user_id);

create table if not exists public.financial_tasks (
  id uuid primary key default gen_random_uuid(),
  user_id uuid not null references auth.users (id) on delete cascade,
  title text not null,
  due_date date,
  amount numeric(14, 2),
  note text,
  is_done boolean not null default false,
  created_at timestamptz not null default timezone('utc', now())
);

create index if not exists financial_tasks_user_id_idx on public.financial_tasks (user_id);

alter table public.recurring_rules add column if not exists is_subscription boolean not null default false;

alter table public.goals enable row level security;
alter table public.financial_tasks enable row level security;

drop policy if exists "goals_select" on public.goals;
drop policy if exists "goals_insert" on public.goals;
drop policy if exists "goals_update" on public.goals;
drop policy if exists "goals_delete" on public.goals;
create policy "goals_select" on public.goals for select using (auth.uid() = user_id);
create policy "goals_insert" on public.goals for insert with check (auth.uid() = user_id);
create policy "goals_update" on public.goals for update using (auth.uid() = user_id) with check (auth.uid() = user_id);
create policy "goals_delete" on public.goals for delete using (auth.uid() = user_id);

drop policy if exists "tasks_select" on public.financial_tasks;
drop policy if exists "tasks_insert" on public.financial_tasks;
drop policy if exists "tasks_update" on public.financial_tasks;
drop policy if exists "tasks_delete" on public.financial_tasks;
create policy "tasks_select" on public.financial_tasks for select using (auth.uid() = user_id);
create policy "tasks_insert" on public.financial_tasks for insert with check (auth.uid() = user_id);
create policy "tasks_update" on public.financial_tasks for update using (auth.uid() = user_id) with check (auth.uid() = user_id);
create policy "tasks_delete" on public.financial_tasks for delete using (auth.uid() = user_id);
