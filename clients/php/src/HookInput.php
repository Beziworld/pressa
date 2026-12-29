<?php

declare(strict_types=1);

namespace Pressa;

/** A new subscription. Written by scripts/reference.ts. */
final readonly class HookInput
{
    public function __construct(
        /** @var string Address that begins with https://. */
        public string $url,
        /** @var string Name of the event: `post.published`, `post.updated`, `post.removed`, `comment.created`, `form.sent`, `order.created`, `order.status`, `booking.made`, `order.refunded`, `stock.low`, `booking.cancelled`, `gift.paid`, `newsletter.joined`, `user.created` or `alarm.raised`. */
        public string $event,
    ) {
    }

    /** @param array<string, mixed> $data */
    public static function from(array $data): self
    {
        return new self(
            url: $data['url'],
            event: $data['event'],
        );
    }
}
