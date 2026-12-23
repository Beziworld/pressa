<?php

declare(strict_types=1);

namespace Pressa;

/** Terms of a taxonomy. Written by scripts/reference.ts. */
final readonly class TermList
{
    public function __construct(
        /** @var list<Term> Terms. */
        public array $items,
    ) {
    }

    /** @param array<string, mixed> $data */
    public static function from(array $data): self
    {
        return new self(
            items: array_map(Term::from(...), $data['items']),
        );
    }
}
