import { DurableObject } from 'cloudflare:workers';
import type { Env } from '../../env';
import type {
  ReserveWorkInput,
  PlanBasis,
  WorkLease,
  SnapshotManifest,
  SyncPlan,
  CommandReservation,
  CommandCompletion,
  ContextProjection,
} from '../types';
import { migrate } from './migrations';
import {
  AccountRepository,
  type ContextEvidenceExtractor,
  type ContextRenderer,
  type ResolveWorkHooks,
} from './repository';
import type { OperationsStore, OperationInput } from '../operations';
import { takeBudget } from './budget';
import type { AgentAnalysis, CustomerCandidates, CatalogSnapshot } from '../types';
import type { WorkflowState, WorkflowReview, ListReviewsInput } from '../service-state';
import type { AutomationPolicy } from '../types';
import { maintainAccount } from '../execution/maintenance';

export interface AutomationDomainHooks {
  resolveWork: ResolveWorkHooks;
  extractContextEvidenceRefs: ContextEvidenceExtractor;
  renderContext: ContextRenderer;
}

export class AutomationAccount extends DurableObject<Env> {
  private readonly repository: AccountRepository;
  constructor(
    ctx: DurableObjectState,
    env: Env,
    private readonly domainHooks?: AutomationDomainHooks,
  ) {
    super(ctx, env);
    this.repository = new AccountRepository(ctx.storage);
    void ctx.blockConcurrencyWhile(async () => {
      migrate(ctx.storage);
      if ((await ctx.storage.getAlarm()) === null)
        await ctx.storage.setAlarm(this.repository.nextMaintenance(Date.now()));
    });
  }
  private requireDomainHooks(): AutomationDomainHooks {
    if (!this.domainHooks) throw Error('AUTOMATION_DOMAIN_HOOKS_NOT_CONFIGURED');
    return this.domainHooks;
  }
  async beginPreparation(lease: WorkLease) {
    return this.repository.beginPreparation(lease);
  }
  async renewPreparation(lease: WorkLease, holder: string) {
    return this.repository.renewPreparation(lease, holder);
  }
  async endPreparation(lease: WorkLease, holder: string) {
    return this.repository.endPreparation(lease, holder);
  }
  async reserveWork(input: ReserveWorkInput) {
    return this.repository.reserveWork(input);
  }
  async prepareOperation(input: OperationInput) {
    return this.repository.prepareOperation(input);
  }
  async getOperation(id: string) {
    return this.repository.getOperation(id);
  }
  async completeDirectOperation(id: string) {
    return this.repository.completeDirectOperation(id);
  }
  async publishOperationContext(id: string) {
    return this.repository.publishOperationContext(id, this.requireDomainHooks().renderContext);
  }
  async getPendingCursor(cursor: string) {
    return this.repository.getPendingCursor(cursor);
  }
  async getPendingActivity(id: string) {
    return this.repository.getPendingActivity(id);
  }
  async closeIgnoredWork(...args: Parameters<AccountRepository['closeIgnoredWork']>) {
    return this.repository.closeIgnoredWork(...args);
  }
  async savePendingPage(...args: Parameters<AccountRepository['savePendingPage']>) {
    return this.repository.savePendingPage(...args);
  }
  async acknowledgeChatHints(id: number) {
    return this.repository.acknowledgeChatHints(id);
  }
  async listAudit(input: { cursor?: string; limit: number }, owner: WorkLease['owner']) {
    return this.repository.listAudit(input, owner);
  }
  async recordPreparationFailure(id: string, owner: WorkLease['owner'], code: import('../../shared/errors').ErrorCode) {
    return this.repository.recordAudit(`preparation_failed_${code}`, id, 0, owner);
  }
  async recordNonCustomerClosure(...args: Parameters<AccountRepository['recordNonCustomerClosure']>) {
    return this.repository.recordNonCustomerClosure(...args);
  }
  async listClosures(...args: Parameters<AccountRepository['listClosures']>) {
    return this.repository.listClosures(...args);
  }
  async recordReprocess(id: string, owner: WorkLease['owner']) {
    return this.repository.recordAudit('reprocess_requested', id, 1, owner);
  }
  async recordOperationReconciled(id: string, owner: WorkLease['owner']) {
    return this.repository.recordAudit('operation_reconciled', id, 1, owner);
  }
  async rearmOperation(...args: Parameters<AccountRepository['rearmOperation']>) {
    return this.repository.rearmOperation(...args);
  }
  async releaseCommands(operationId: string, expected: string) {
    return this.repository.releaseCommands(operationId, expected);
  }
  async recordOperationReleased(id: string, owner: WorkLease['owner']) {
    return this.repository.recordAudit('operation_released', id, 1, owner);
  }
  async recordOperationRetried(id: string, owner: WorkLease['owner']) {
    return this.repository.recordAudit('operation_retried', id, 1, owner);
  }
  async getPreparationInfrastructure() {
    const sql = this.ctx.storage.sql;
    sql
      .exec(
        'SELECT data FROM events LIMIT 0; SELECT version FROM snapshot_manifest LIMIT 0; SELECT version FROM plans LIMIT 0; SELECT event_id FROM pending_activity LIMIT 0; SELECT cursor FROM pending_cursors LIMIT 0',
      )
      .toArray();
    sql
      .exec(
        'SELECT fence FROM work LIMIT 0; SELECT fence FROM identity_reservations LIMIT 0; SELECT work_id FROM preparation_locks LIMIT 0',
      )
      .toArray();
    return { policy: this.repository.getExecutionPolicy() };
  }
  async getExecutionPolicy() {
    return this.repository.getExecutionPolicy();
  }
  async getWorkflow(id: string): Promise<string | undefined> {
    const state = this.repository.getWorkflow(id);
    return state ? JSON.stringify(state) : undefined;
  }
  async saveWorkflow(state: WorkflowState, revision: number) {
    return this.repository.saveWorkflow(state, revision);
  }
  async getServicePlan(id: string): Promise<string | undefined> {
    const plan = this.repository.getServicePlan(id);
    return plan ? JSON.stringify(plan) : undefined;
  }
  async getContextConversationIds(customerId: string, limit: number) {
    return this.repository.getContextConversationIds(customerId, limit);
  }
  async findContext(customerId: string) {
    try {
      return this.repository.getContext(customerId);
    } catch {
      return undefined;
    }
  }
  async updatePolicy(policy: AutomationPolicy, version: number, owner?: WorkLease['owner']) {
    return this.repository.updatePolicy(policy, version, owner);
  }
  async putReview(review: WorkflowReview) {
    return this.repository.putReview(review);
  }
  async listReviews(input: ListReviewsInput, owner: WorkLease['owner']) {
    return this.repository.listReviews(input, owner);
  }
  async resolveReview(input: unknown, owner: WorkLease['owner']) {
    return this.repository.resolveReview(input, owner);
  }
  async reviewAnalysis(analysis: AgentAnalysis, basis: PlanBasis) {
    return this.repository.reviewAnalysis(analysis, basis);
  }
  async getServiceStatus(owner: WorkLease['owner']) {
    return this.repository.getServiceStatus(owner);
  }
  async getOperationByRequest(id: string) {
    return this.repository.getOperationByRequest(id);
  }
  async reserveExecutionCommand(id: string, key: string) {
    return this.repository.reserveExecutionCommand(id, key);
  }
  async getExecutionCommand(key: string) {
    return this.repository.getExecutionCommand(key);
  }
  async beginDispatch(id: string, key: string) {
    return this.repository.beginDispatch(id, key);
  }
  async finishDispatch(...args: Parameters<OperationsStore['finishDispatch']>) {
    return this.repository.finishDispatch(...args);
  }
  async settleReconciliation(...args: Parameters<OperationsStore['settleReconciliation']>) {
    return this.repository.settleReconciliation(...args);
  }
  async setOperationStatus(...args: Parameters<OperationsStore['setOperationStatus']>) {
    const status = this.repository.setOperationStatus(...args);
    const next = this.repository.nextMaintenance(Date.now());
    const current = await this.ctx.storage.getAlarm();
    if (current === null || next < current) await this.ctx.storage.setAlarm(next);
    return status;
  }
  async getSnapshotVersion(workId: string) {
    return this.repository.getSnapshotVersion(workId);
  }
  async installSnapshot(lease: WorkLease, manifest: SnapshotManifest, workflow?: WorkflowState) {
    return this.repository.installSnapshot(lease, manifest, workflow);
  }
  async savePlan(plan: SyncPlan, basis: PlanBasis) {
    return this.repository.savePlan(plan, basis);
  }
  async getContext(customerId: string) {
    return this.repository.getContext(customerId);
  }
  async saveContextProjection(projection: ContextProjection, basis: PlanBasis) {
    return this.repository.saveContextProjection(
      projection,
      basis,
      this.requireDomainHooks().extractContextEvidenceRefs,
    );
  }
  async refreshCustomerContext(customerId: string, expectedVersion: number) {
    return this.repository.refreshCustomerContext(customerId, expectedVersion, this.requireDomainHooks().renderContext);
  }
  async getCustomerDemand(customerId: string, demandId: string) {
    return this.repository.getCustomerDemand(customerId, demandId);
  }
  async getPreparationBasis(customerId: string) {
    return this.repository.getPreparationBasis(customerId);
  }
  async findLinkedCustomer(refs: CustomerCandidates['verifiedLinks']) {
    return this.repository.findLinkedCustomer(refs);
  }
  async resolveWork(
    analysis: AgentAnalysis,
    candidates: CustomerCandidates,
    catalog: CatalogSnapshot,
    basis: PlanBasis,
  ) {
    return this.repository.resolveWork(analysis, candidates, catalog, basis, this.requireDomainHooks().resolveWork);
  }
  async reserveCommand(input: CommandReservation) {
    return this.repository.reserveCommand(input);
  }
  async completeCommand(input: CommandCompletion) {
    return this.repository.completeCommand(input);
  }
  async recordAttachmentDelivery(...args: Parameters<AccountRepository['recordAttachmentDelivery']>) {
    return this.repository.recordAttachmentDelivery(...args);
  }
  async getAttachmentEvidence(...args: Parameters<AccountRepository['getAttachmentEvidence']>) {
    return this.repository.getAttachmentEvidence(...args);
  }
  async markAttachmentsCovered(...args: Parameters<AccountRepository['markAttachmentsCovered']>) {
    return this.repository.markAttachmentsCovered(...args);
  }
  async takeBudget(product: 'crm' | 'chat', now: number) {
    return takeBudget(this.ctx.storage, product, now);
  }
  /** Receives server-verified identities only. A mismatch requires explicit operator reconfiguration. */
  async activate(input: { crmAccountId: string; chatAccountId: string }) {
    return this.repository.activate(input);
  }
  async maintainAccount(now: number) {
    // Re-arm before network I/O and again on completion: a queue outage cannot
    // exhaust the platform's finite alarm retries and strand durable work.
    await this.ctx.storage.setAlarm(now + 300_000);
    try {
      return await maintainAccount(now, {
        repository: this.repository,
        queue: this.env.AUTOMATION_QUEUE,
        renderContext: this.domainHooks?.renderContext,
      });
    } finally {
      await this.ctx.storage.setAlarm(this.repository.nextMaintenance(Date.now()));
    }
  }
  async alarm() {
    await this.maintainAccount(Date.now());
  }
}
