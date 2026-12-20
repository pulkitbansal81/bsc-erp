-- v88: "OWNER" party — malik cashier ko cash de/le (payments IN/OUT), ledger = owner account
insert into ws_parties(code, name, phone, ptype, price_list, status, created_by)
values ('OWNER', 'OWNER (Malik) — cash in/out', '', 'CUSTOMER', 'P1', 'Active', 'system')
on conflict (code) do update set status = 'Active';
