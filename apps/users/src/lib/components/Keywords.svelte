<script lang="ts">
	import { resolve } from '$app/paths';
	let { words }: { words: string[] } = $props();
</script>

{#if words.length}
	<ul class="flex flex-wrap gap-2" aria-label="Märksõnad">
		{#each words as word, index (index)}
			<li class="min-w-0">
				<a
					class="chip max-w-full wrap-anywhere whitespace-normal"
					href={resolve(`/search?q=${encodeURIComponent(word)}`)}
				>
					{word}
				</a>
			</li>
		{/each}
	</ul>
{/if}
