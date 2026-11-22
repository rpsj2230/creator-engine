"use client";

// Fills the address field with the address the app is open on right now.
export function UseCurrentAddress({ inputId }: { inputId: string }) {
  return (
    <button
      type="button"
      className="btn-secondary"
      onClick={() => {
        const input = document.getElementById(inputId) as HTMLInputElement | null;
        if (input) input.value = window.location.origin;
      }}
    >
      Use the address I am on
    </button>
  );
}
