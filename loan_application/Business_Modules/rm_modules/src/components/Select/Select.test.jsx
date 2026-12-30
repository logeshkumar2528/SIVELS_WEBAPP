import React from 'react';
import { cleanup, fireEvent, render, screen } from '@testing-library/react';
import { afterEach, describe, expect, it, vi } from 'vitest';
import Select from './Select';

const BANKS = [
  { value: 1, label: 'Axis Bank' },
  { value: 2, label: 'HDFC Bank' },
  { value: 3, label: 'State Bank of India' },
];

function openSelect(props = {}) {
  const onChange = vi.fn();
  render(
    <Select value="" onChange={onChange} options={BANKS} placeholder="Select Bank" noResultsText="No bank found" {...props} />
  );
  fireEvent.click(screen.getByRole('combobox'));
  return onChange;
}

const search = (text) => fireEvent.change(screen.getByRole('searchbox'), { target: { value: text } });
const optionLabels = () => screen.queryAllByRole('option').map((o) => o.textContent);

describe('Select with search', () => {
  afterEach(cleanup);

  it('focuses the search box and filters by any part of the name', () => {
    const onChange = openSelect({ searchable: true });
    expect(document.activeElement).toBe(screen.getByRole('searchbox'));
    expect(optionLabels()).toHaveLength(3);

    search(' dfc');
    expect(optionLabels()).toEqual(['HDFC Bank']);

    fireEvent.click(screen.getByText('HDFC Bank'));
    expect(onChange).toHaveBeenCalledWith(2);
    expect(screen.queryByRole('searchbox')).toBeNull();
  });

  it('selects with the arrow keys and Enter', () => {
    const onChange = openSelect({ searchable: true });
    search('bank');
    fireEvent.keyDown(screen.getByRole('searchbox'), { key: 'ArrowDown' });
    fireEvent.keyDown(screen.getByRole('searchbox'), { key: 'Enter' });
    expect(onChange).toHaveBeenCalledWith(2);
  });

  it('shows a message and selects nothing when there is no match', () => {
    const onChange = openSelect({ searchable: true });
    search('xyz');
    expect(screen.getByText('No bank found')).toBeTruthy();
    fireEvent.keyDown(screen.getByRole('searchbox'), { key: 'Enter' });
    expect(onChange).not.toHaveBeenCalled();
  });

  it('stays open when the window resizes, as a phone keyboard does', () => {
    openSelect({ searchable: true });
    fireEvent(window, new Event('resize'));
    expect(screen.getByRole('searchbox')).toBeTruthy();
  });

  it('has no search box unless asked for', () => {
    const onChange = openSelect();
    expect(screen.queryByRole('searchbox')).toBeNull();
    fireEvent.click(screen.getByText('Axis Bank'));
    expect(onChange).toHaveBeenCalledWith(1);
  });
});
