import i18n from './index';
import en from './locales/statement.en.json';
import de from './locales/statement.de.json';
import fr from './locales/statement.fr.json';

// Keep the transfer review vocabulary in the lazy issuer route.
for (const [language, statement] of Object.entries({ en, de, fr })) {
  i18n.addResourceBundle(language, 'translation', { statement });
}
