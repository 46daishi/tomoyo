<script>
    import DropdownSelect from '$lib/components/DropdownSelect.svelte';

    /** @typedef {{ value: string | number, label: string }} SelectOption */
    /** @typedef {{ options?: SelectOption[], value?: string | number, disabled?: boolean, label?: string, icon?: string, onChange?: (value: string | number) => void }} SelectInputProps */

    /**
     * Styled select used across settings, filters, and modals. It shares the
     * custom popover from DropdownSelect, so every list is themed instead of
     * falling back to the OS-native menu.
     *
     * @type {SelectInputProps}
     */
    let { options = [], value = '', disabled = false, label = '', icon = '', onChange = () => {} } = $props();
</script>

<DropdownSelect {options} {value} {disabled} {label} {icon} {onChange} />
