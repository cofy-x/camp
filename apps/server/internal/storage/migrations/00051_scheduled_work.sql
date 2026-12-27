-- +goose Up
-- Keep the original journal and sequence identities. An automatic timer
-- admission has its own provenance, separate from assessment and delivery.
CREATE TABLE orchestration_records_next (
 seq INTEGER PRIMARY KEY AUTOINCREMENT,
 source TEXT NOT NULL CHECK(source IN ('room','task')),
 event_id TEXT NOT NULL,
 room_id TEXT NOT NULL REFERENCES rooms(id),
 message_id TEXT REFERENCES messages(id),
 task_id TEXT REFERENCES collaboration_tasks(id),
 value TEXT NOT NULL CHECK(coalesce(json_valid(value)
  AND json_extract(value,'$.trigger.source')=source
  AND json_extract(value,'$.trigger.eventId')=event_id
  AND json_extract(value,'$.trigger.roomId')=room_id
  AND coalesce(json_extract(value,'$.trigger.messageId'),'')=coalesce(message_id,'')
  AND coalesce(json_extract(value,'$.trigger.taskId'),'')=coalesce(task_id,'')
  AND (json_extract(value,'$.trigger.actorKind')='user' OR (
   json_extract(value,'$.trigger.actorKind')='system'
   AND json_extract(value,'$.trigger.actorId')='automation'
   AND source='task' AND task_id IS NOT NULL
   AND json_extract(value,'$.trigger.kind')='task.start'
   AND json_extract(value,'$.decision.outcome')='accept'
   AND json_array_length(value,'$.mandates')=1
   AND json_type(value,'$.trigger.automation.policyId')='text'
   AND length(json_extract(value,'$.trigger.automation.policyId'))>0
   AND json_type(value,'$.trigger.automation.policyRevision')='integer'
   AND json_extract(value,'$.trigger.automation.policyRevision')>0
   AND json_type(value,'$.trigger.automation.evaluationId')='text'
   AND length(json_extract(value,'$.trigger.automation.evaluationId'))>0
   AND json_type(value,'$.trigger.automation.sourceEventIds')='array'
   AND json_array_length(value,'$.trigger.automation.sourceEventIds') BETWEEN 1 AND 20
  ) OR (
   json_extract(value,'$.trigger.actorKind')='system'
   AND json_extract(value,'$.trigger.actorId')='github-delivery'
   AND source='task' AND task_id IS NOT NULL
   AND json_extract(value,'$.trigger.kind')='task.start'
   AND json_extract(value,'$.decision.outcome')='accept'
   AND json_array_length(value,'$.mandates')=1
   AND json_type(value,'$.trigger.deliveryRepair.deliveryId')='text'
   AND length(json_extract(value,'$.trigger.deliveryRepair.deliveryId'))=32
   AND json_type(value,'$.trigger.deliveryRepair.revision')='integer'
   AND json_extract(value,'$.trigger.deliveryRepair.revision')>0
   AND length(json_extract(value,'$.trigger.deliveryRepair.headSha'))=40
   AND json_extract(value,'$.trigger.deliveryRepair.attempt') BETWEEN 1 AND 3
  ) OR (
   json_extract(value,'$.trigger.actorKind')='system'
   AND json_extract(value,'$.trigger.actorId')='timer'
   AND source='task' AND task_id IS NOT NULL
   AND json_extract(value,'$.trigger.kind')='task.start'
   AND json_extract(value,'$.decision.outcome')='accept'
   AND json_extract(value,'$.decision.reason')='approved_schedule'
   AND json_array_length(value,'$.mandates')=1
   AND length(json_extract(value,'$.trigger.workItemId'))>0
   AND json_extract(value,'$.trigger.sourceEventId') LIKE 'timer:%'
   AND length(json_extract(value,'$.trigger.schedule.grant'))=64
   AND json_type(value,'$.trigger.schedule.dueAt')='text'
   AND json_extract(value,'$.trigger.schedule.number') BETWEEN 1 AND 100
  ))
  AND json_type(value,'$.decision.policyVersion')='text'
  AND length(json_extract(value,'$.decision.policyVersion'))>0
  AND json_extract(value,'$.decision.outcome') IN ('accept','context','ignore','stop')
  AND json_type(value,'$.decision.recipientAgentIds')='array'
  AND json_type(value,'$.decision.work')='array'
  AND json_type(value,'$.mandates')='array',0)),
 UNIQUE(source,event_id)
);
INSERT INTO orchestration_records_next(seq,source,event_id,room_id,message_id,task_id,value)
 SELECT seq,source,event_id,room_id,message_id,task_id,value FROM orchestration_records;
DROP TABLE orchestration_records;
ALTER TABLE orchestration_records_next RENAME TO orchestration_records;
CREATE INDEX orchestration_room_page ON orchestration_records(room_id,seq);


CREATE UNIQUE INDEX scheduled_work_occurrence
 ON orchestration_records(json_extract(value,'$.trigger.workItemId'),json_extract(value,'$.trigger.schedule.dueAt'))
 WHERE json_extract(value,'$.trigger.actorKind')='system' AND json_extract(value,'$.trigger.actorId')='timer';
