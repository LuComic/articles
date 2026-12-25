<script lang="ts">
	import AbstractImage from './AbstractImage.svelte';

	let {
		url,
		topic,
		class: className = '',
		eager = false
	}: {
		url: string | null;
		topic: string;
		class?: string;
		eager?: boolean;
	} = $props();

	let failedUrl = $state<string | null>(null);
</script>

{#if url && failedUrl !== url}
	{#key url}
		<img
			class={`w-full rounded-sm object-cover ${className}`}
			src={url}
			alt=""
			loading={eager ? 'eager' : 'lazy'}
			onerror={(event) => {
				failedUrl = event.currentTarget.getAttribute('src');
			}}
		/>
	{/key}
{:else}
	<AbstractImage {topic} class={className} />
{/if}
