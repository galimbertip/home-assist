# Studio: ascolto di una telefonata in vivavoce

Prova del 2 gennaio 2027. Domanda: un tablet vicino al telefono in vivavoce può riconoscere una truffa senza mandare l'audio fuori casa?

## Come
28 telefonate inventate (`tests/listen/telefonate.json`): 14 truffe e 14 normali, alcune volutamente ambigue. 12 servono a tarare le regole; 16 sono state guardate una volta sola, a regole ferme. Voci sintetiche italiane, banda telefonica, poi eco e rumore simulati:
- **vivavoce:** telefono a circa 30 cm, stanza tranquilla (voce 8 dB sopra l'eco, rumore a 20 dB);
- **difficile:** telefono lontano e TV accesa (voce pari all'eco, rumore a 10 dB).

## Risultati, truffe riconosciute nel gruppo di verifica

| Riconoscitore (sul dispositivo) | Voce pulita | Vivavoce | Difficile |
|---|---|---|---|
| Testo esatto, senza errori di ascolto | 6 su 8 | – | – |
| Parakeet 0.6B v3 (scaricamento di circa 490 MB) | 6 su 8 | **4 su 8** | 1 su 8 |
| Whisper small | non misurato | 3 su 8 | non misurato |
| Whisper base | 1 su 8 | 1 su 8 | 0 su 8 |

Falsi allarmi: 0 su 8 in tutte le prove di verifica. Nel gruppo di taratura, in vivavoce: Parakeet 5 su 6, small 2 su 6, base 1 su 6.

## Cosa significa
- I falsi allarmi sembrano pochi, ma le truffe perse sono troppe: può essere un aiuto in più, **mai una protezione**.
- Conta soprattutto il riconoscitore, poi la distanza del telefono.
- Le regole perdono le truffe raccontate con parole normali ("tienilo per te", "numero nuovo").

## Limiti
- Campione piccolo: 4 su 8 può voler dire molto meno o molto di più. Zero falsi allarmi su 8 non garantisce che siano rari.
- Testi, regole e divisione in gruppi hanno lo stesso autore: i risultati sono probabilmente ottimistici.
- Voci sintetiche, non persone; eco e rumore simulati, non un vero vivavoce.
- **Il riconoscitore del browser usato dal prototipo non è stato misurato**: serve un tablet vero.
- La voce sintetica cambia a ogni generazione: una nuova esecuzione dà numeri un po' diversi.

## Rifarla
Python con `sherpa-onnx<2` e `numpy`; modelli dalle release `asr-models` e `tts-models` di k2-fsa/sherpa-onnx (`vits-piper-it_IT-paola-medium`, `vits-piper-it_IT-riccardo-x_low`, `silero_vad.onnx`, i riconoscitori in tabella). Creare prima l'audio (`misura.py … audio vivavoce`), poi un riconoscitore alla volta. Niente di tutto questo fa parte dell'app.
