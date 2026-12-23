-- +goose Up
DROP INDEX work_item_expiry_due;
UPDATE work_items SET value = json_remove(json_set(value,
 '$.expiresAt', coalesce(json_extract(value,'$.expiresAt'),json_extract(value,'$.deadline')),
 '$.completionMode', CASE WHEN json_extract(value,'$.completionMode')='automatic' THEN 'automatic' ELSE 'human' END
), '$.deadline');
CREATE INDEX work_item_expiry_due ON work_items(julianday(json_extract(value,'$.expiresAt')),seq)
WHERE status NOT IN ('completed','cancelled') AND coalesce(json_extract(value,'$.stopRequested'),0)=0
 AND coalesce(json_extract(value,'$.observedAuthorizationExpiry'),'')<>json_extract(value,'$.expiresAt')
 AND (status<>'needs_attention' OR coalesce(json_extract(value,'$.workRecovery.kind'),'')<>'renew_authorization');

-- +goose Down
DROP INDEX work_item_expiry_due;
UPDATE work_items SET value=json_set(value,'$.deadline',json_extract(value,'$.expiresAt'));
CREATE INDEX work_item_expiry_due ON work_items(julianday(json_extract(value,'$.deadline')),seq)
WHERE status NOT IN ('completed','cancelled') AND coalesce(json_extract(value,'$.stopRequested'),0)=0
 AND coalesce(json_extract(value,'$.observedAuthorizationExpiry'),'')<>json_extract(value,'$.deadline')
 AND (status<>'needs_attention' OR coalesce(json_extract(value,'$.workRecovery.kind'),'')<>'renew_authorization');
