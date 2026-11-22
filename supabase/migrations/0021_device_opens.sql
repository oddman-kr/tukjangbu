-- 앱을 연 기기(로그인 전 포함) 하루 1줄: 이름·계정 없이 앱이 만든 무작위 기기 번호만 남겨요
-- touch_open(기기번호, 플랫폼, 로그인 여부, 둘러보기 여부) — anon도 호출 가능, admin_opens() — 관리자 대시보드용
-- (실제 정의는 Supabase에 'device_opens' 마이그레이션으로 적용됨)
create table if not exists public.device_opens (
  device_id text not null check (device_id ~ '^[a-f0-9]{32}$'),
  day date not null,
  platform text not null default 'web' check (platform in ('android','web')),
  logged_in boolean not null default false,
  demo boolean not null default false,
  first_at timestamptz not null default now(),
  primary key (device_id, day)
);
alter table public.device_opens enable row level security;
