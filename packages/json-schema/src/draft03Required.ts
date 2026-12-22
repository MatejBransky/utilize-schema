import { LegacyRequiredHoister } from './legacyRequired';

/**
 * Turns draft-03's `required: true` on property schemas into the `required`
 * array on the object that the generators read, one document at a time.
 * Same-document `$ref` targets are followed; see {@link LegacyRequiredHoister}.
 */
export class Draft03RequiredHoister extends LegacyRequiredHoister {
	constructor(document: unknown) {
		super(document, {
			keyword: 'required',
			requiredWhenFlag: true,
			defaultRequired: false,
		});
	}
}
