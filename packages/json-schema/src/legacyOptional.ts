import { LegacyRequiredHoister } from './legacyRequired';

/**
 * Turns draft-01/draft-02's `optional: true` on property schemas into the
 * `required` array on the object that the generators read. A property is
 * required unless its flag says optional, and same-document `$ref` targets are
 * followed; see {@link LegacyRequiredHoister}.
 */
export class LegacyOptionalHoister extends LegacyRequiredHoister {
	constructor(document: unknown) {
		super(document, {
			keyword: 'optional',
			requiredWhenFlag: false,
			defaultRequired: true,
		});
	}
}
