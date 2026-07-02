export const WITHDRAWAL_QUEUE = 'withdrawal-processing';
export const PROCESS_WITHDRAWAL_JOB = 'process-withdrawal';

export interface ProcessWithdrawalJobData {
  withdrawalId: string;
}
