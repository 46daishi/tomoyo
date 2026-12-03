<script>
    import { frequencyTier, frequencyRank } from '$lib/frequency.js';

    let { entry, compact = false } = $props();

    let freqTier = $derived(frequencyTier(entry));
    let freqRank = $derived(frequencyRank(entry));
    let freqLabel = $derived(
        freqTier === 'common' ? 'Common' : freqTier === 'uncommon' ? 'Uncommon' : 'Rare'
    );
    let freqTitle = $derived(
        freqTier === 'common'
            ? 'Common in visual novels (top 20k of the Jiten VN list)'
            : freqTier === 'uncommon'
                ? 'Less common in visual novels (rank 20k–60k)'
                : 'Rare or unlisted in visual novels'
    );
</script>

{#if !compact || freqRank !== null}
    <span class="freq-tag freq-tier-{freqTier}" class:compact title={freqTitle}>
        {#if compact}
            <span class="freq-num">#{freqRank.toLocaleString('en-US')}</span>
        {:else}
            {freqLabel}{#if freqRank !== null}<span class="freq-num">#{freqRank.toLocaleString('en-US')}</span>{/if}
        {/if}
    </span>
{/if}
{#if entry.kana_only}
    <span class="freq-tag freq-uk" title="Usually written using kana alone">UK</span>
{/if}
