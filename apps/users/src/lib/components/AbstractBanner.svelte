<script lang="ts">
	import AbstractImage from './AbstractImage.svelte';

	let {
		topic,
		class: className = '',
		heading = false
	}: {
		topic: string;
		class?: string;
		heading?: boolean;
	} = $props();

	const labelClass =
		'display-font rounded-sm bg-(--paper) px-4 py-2 text-center text-2xl md:text-4xl';
</script>

<div
	class={`relative grid h-[clamp(100px,25vw,200px)] place-items-center overflow-hidden rounded-sm ${className}`}
>
	<AbstractImage {topic} rows={5} class="absolute! inset-0" />
	{#if heading}
		<h1 class="relative {labelClass}">{topic}</h1>
	{:else}
		<span class="relative {labelClass}">{topic}</span>
	{/if}
</div>
