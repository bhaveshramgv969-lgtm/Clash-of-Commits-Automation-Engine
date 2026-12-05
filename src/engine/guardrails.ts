import { ResourceSnapshot, SafetyGuardrails } from '../types/workflow';

/**
 * Result of evaluating a Gem-consuming action against the Zero-Gem-Spend Lock.
 */
export interface GemGuardrailDecision {
  allowed: boolean;
  gemsSpent: number;
  reason: string;
}

/**
 * Result of evaluating loop continuation bounds (Max Raid Limit & Minimum Trophy Floor).
 */
export interface LoopGuardrailDecision {
  canContinue: boolean;
  haltReason?: 'MAX_RAID_LIMIT' | 'MIN_TROPHY_FLOOR';
  message: string;
}

/**
 * Result of enforcing state-reducer-level Zero-Gem-Spend invariants.
 */
export interface InvariantEnforcementResult {
  safeResources: ResourceSnapshot;
  gemViolationBlocked: boolean;
}

/**
 * Evaluates whether an action requesting Gems is permitted under current guardrails.
 *
 * @param requestedGems - Number of Gems the action attempts to deduct.
 * @param actionDescription - Human-readable label of the requested action.
 * @param guardrails - Active Hard Safety Guardrails configuration.
 * @returns Decision indicating whether the spend is allowed and actual `gemsSpent`.
 */
export function checkGemSpendGuardrail(
  requestedGems: number,
  actionDescription: string,
  guardrails: SafetyGuardrails
): GemGuardrailDecision {
  if (!Number.isFinite(requestedGems) || requestedGems <= 0) {
    return {
      allowed: true,
      gemsSpent: 0,
      reason: 'No gems required for step.',
    };
  }

  if (guardrails.zeroGemSpendLock) {
    return {
      allowed: false,
      gemsSpent: 0,
      reason: `Zero-Gem-Spend Lock intercepted "${actionDescription}" (${Math.round(requestedGems)} Gems blocked).`,
    };
  }

  return {
    allowed: true,
    gemsSpent: Math.round(requestedGems),
    reason: `Approved ${Math.round(requestedGems)} Gems for "${actionDescription}" (Zero-Gem-Spend Lock disabled).`,
  };
}

/**
 * State-reducer-level Zero-Gem-Spend invariant guard.
 * Guarantees Gems can never decrease while `zeroGemSpendLock` is active,
 * regardless of which code path produced the candidate resource snapshot.
 *
 * @param prevResources - Resource snapshot prior to step transition.
 * @param candidateResources - Proposed resource snapshot after step transition.
 * @param guardrails - Active Hard Safety Guardrails configuration.
 * @returns Sanitized resource snapshot and flag indicating whether a gem deduction was blocked.
 */
export function enforceResourceInvariants(
  prevResources: ResourceSnapshot,
  candidateResources: ResourceSnapshot,
  guardrails: SafetyGuardrails
): InvariantEnforcementResult {
  if (guardrails.zeroGemSpendLock && candidateResources.gems < prevResources.gems) {
    return {
      safeResources: {
        ...candidateResources,
        gems: prevResources.gems,
      },
      gemViolationBlocked: true,
    };
  }

  return {
    safeResources: candidateResources,
    gemViolationBlocked: false,
  };
}

/**
 * Evaluates loop boundary guardrails (`minTrophyFloor` and `maxRaidLimit`)
 * before starting the next raid cycle.
 *
 * @param raidsCompleted - Total completed raids in the current run.
 * @param resources - Current village resource and trophy snapshot.
 * @param guardrails - Active Hard Safety Guardrails configuration.
 * @returns Continuation decision with optional halt reason and log message.
 */
export function checkLoopGuardrails(
  raidsCompleted: number,
  resources: ResourceSnapshot,
  guardrails: SafetyGuardrails
): LoopGuardrailDecision {
  if (resources.trophies < guardrails.minTrophyFloor) {
    return {
      canContinue: false,
      haltReason: 'MIN_TROPHY_FLOOR',
      message: `Minimum Trophy Floor reached (${resources.trophies} < ${guardrails.minTrophyFloor}). Workflow halted safely.`,
    };
  }

  if (raidsCompleted >= guardrails.maxRaidLimit) {
    return {
      canContinue: false,
      haltReason: 'MAX_RAID_LIMIT',
      message: `Max Raid Limit reached (${raidsCompleted}/${guardrails.maxRaidLimit} raids). Cycle complete.`,
    };
  }

  return {
    canContinue: true,
    message: `Guardrails nominal (${raidsCompleted}/${guardrails.maxRaidLimit} raids · ${resources.trophies} trophies >= ${guardrails.minTrophyFloor} floor).`,
  };
}
