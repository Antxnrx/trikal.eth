# Bloxchain Protocol feedback

trikal uses a Bloxchain governed account on Sepolia to control who may change its ENS records:
- The scorer may write the score immediately, with one signature.
- The agent may change nothing.
- The owner may change the agent's mandate only after the account's time lock.

Versions: `@bloxchain/sdk` 2.0.2, `@bloxchain/contracts` 2.0.0, viem 2.58, official catalog `createx-v1.1.0` on Sepolia. Code: [`agent/src/governed.ts`](agent/src/governed.ts).

We rehearsed the whole flow on a local fork of Sepolia before the live run. Live transaction links are in [`deployments/governed.json`](deployments/governed.json).

## What worked well

- **Official addresses from the package.** `resolveOfficialNetwork`, `getOfficialBasicMint` and `getOfficialAddress` gave the factory and definition addresses with no copy-pasted constants.
- **Named refusals.** `extractRevertData` plus `ALL_ERROR_ABI` turned every refusal into a readable error before we mined it:
  - `NoPermission(agent)`
  - `TargetNotWhitelisted(target, selector)`
  - `BeforeReleaseTime(release, now)`

  Showing an allowed and a refused action side by side took almost no extra code.
- **Checking the inner result.** `readInnerOutcomes` caught the one real trap: a mined transaction is not a completed action. We fail the step unless the inner outcome is `COMPLETED`.
- **Two execution paths.** The split between one-signature execution and a time-locked request made the policy easy to state. The scorer's action is instant; a change to the agent's own limits waits a day.

- **Adding targets later was easy.** When each agent got its own ENS name, we deployed three more score writers and whitelisted them with one guard batch ([tx](https://sepolia.etherscan.io/tx/0xcf40da11ca1850d40024efdd64540528054659d28eae0b194a7165607028cf7e)). The function and the roles were already registered, so the scorer could write every agent's score straight away, still with one signature each.

## Suggestions

1. **Name the refused party.** Our first attempt to show "the agent is refused" mined as `NoPermission(<broadcaster>)`. It was the agent who signed a meta-transaction for a function with no meta actions registered. The refusal was correct, but it named the submitter, not the signer. We switched to the agent calling the time-lock path directly, which reverts `NoPermission(agent)`. Checking the signer's grant before the broadcaster's, or naming both, would make audits clearer.
2. **Argument constraints.** The guard checks the target and the function, not the arguments. So a role allowed to call an ENS resolver's `setText` can write any key. We added a 20-line adapter ([`TrikalScoreWriter.sol`](contracts/src/TrikalScoreWriter.sol)) that writes only `trikal.score`, and now deploy one per ENS name (four so far). An optional rule such as "first string argument must equal X" would remove the need for adapters like this.
3. **A shorter minimum time lock on test networks.** The official BasicAccount accepts 1 to 90 days, so a time-locked change cannot complete inside a hackathon demo. We show the pending request, an early approve refused on-chain, and the approval once the day has passed. A test-network minimum of minutes would let builders show the whole cycle.
4. **Gas defaults for configuration batches.** The SDK's default gas envelopes for guard and role batches are 1M and 2M. Our 4- and 8-action batches ran with a 20M limit, as the getting-started guide and other builders' notes advise. Sizing the envelope from the number of actions would save a failed first try.
5. **Holding name tokens.** BasicAccount has no `onERC1155Received`, so it cannot hold an ENSv2 name (ENSv2 names are ERC-1155 tokens). We kept the token with the owner and gave the account record-level write rights on the resolver instead. A receiver hook, or a note in the docs, would help ENS integrations.
