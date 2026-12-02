-- v52.1: PO stage (aage ke steps ke liye): '' | 'In Transit' | 'Received'
alter table ws_po add column if not exists stage text not null default '';
