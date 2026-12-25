-- v113: premium dealers (Ziva par actual stock qty dikhta hai; regular ko sirf available/nahi)
alter table ws_parties add column if not exists premium boolean not null default false;
