import i18n from './index';
import en from './locales/draftReview.en.json';
import de from './locales/draftReview.de.json';
import fr from './locales/draftReview.fr.json';

for (const [language, draftReview] of Object.entries({ en, de, fr })) {
  i18n.addResourceBundle(language, 'translation', { draftReview });
}
