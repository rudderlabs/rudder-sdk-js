const QueueStatuses = {
  IN_PROGRESS: 'inProgress',
  QUEUE: 'queue',
  RECLAIM_START: 'reclaimStart',
  RECLAIM_END: 'reclaimEnd',
  ACK: 'ack',
  BATCH_QUEUE: 'batchQueue',
  // Refreshed instead of ACK while the queue holds events until consent
  PRE_CONSENT_ACK: 'preConsentAck',
};

export { QueueStatuses };
