import { ResourceSnapshot, SafetyGuardrails } from '../types/workflow';

export interface GemGuardrailDecision {
  allowed: boolean;
  gemsSpent: number;
  reason: string;
}

export interface LoopGuardrailDecision {
  canContinue: boolean;
  haltReason?: 'MAX_RAID_LIMIT' | 'MIN_TROPHY_FLOOR';
  message: string;
}

export function checkGemSpendGuardrail(
  requestedGems: number,
  actionDescription: string,
  guardrails: SafetyGuardrails
): GemGuardrailDecision {
  if (requestedGems <= 0) {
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
      reason: `Zero-Gem-Spend Lock intercepted "${actionDescription}" (${requestedGems} Gems blocked).`,
    };
  }

  return {
    allowed: true,
    gemsSpent: requestedGems,
    reason: `Approved ${requestedGems} Gems for "${actionDescription}" (Zero-Gem-Spend Lock disabled).`,
  };
}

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
