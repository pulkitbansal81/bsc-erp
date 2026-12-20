-- v91: device trust + OTP (naye device par WhatsApp OTP, 90 din trusted), Admin device list/revoke
create table if not exists auth_devices (
  id bigserial primary key,
  username text not null,
  device_id text not null,
  label text not null default '',
  ua text not null default '',
  ip text not null default '',
  geo text not null default '',
  trusted_at timestamptz not null default now(),
  last_seen timestamptz not null default now(),
  revoked boolean not null default false,
  revoked_by text not null default '',
  unique (username, device_id)
);
create index if not exists auth_devices_user_idx on auth_devices(username);
create table if not exists auth_otps (
  username text not null,
  device_id text not null,
  code_hash text not null,
  expires_at timestamptz not null,
  attempts int not null default 0,
  sent_to text not null default '',
  created_at timestamptz not null default now(),
  primary key (username, device_id)
);
