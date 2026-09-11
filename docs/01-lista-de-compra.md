# 01 · Lista de compra

Qué comprar para montar **un nodo de sensores** (una maceta monitorizada). Todo se encuentra en Amazon o AliExpress; en AliExpress cuesta la mitad pero tarda semanas.

## Imprescindible

| Pieza | Qué es | Precio aprox. |
|---|---|---|
| **ESP32 DevKit** (30 o 38 pines, con WiFi) | El "cerebro": mide y envía los datos por WiFi | 5–9 € |
| **Sensor capacitivo de humedad de suelo v1.2/v2.0** | Se clava en la tierra y mide cuánta agua hay | 2–4 € |
| **Cables dupont surtidos** (pack de 40, con macho-hembra y macho-macho) | Para conectar sensores y protoboard sin soldar: el montaje completo lleva ~10 macho-hembra y 2 macho-macho | 3–5 € |
| **Mini protoboard (400 puntos)** | Reparte el único pin `3V3` del ESP32 entre los tres módulos. Solo te la puedes saltar si montas nada más que el sensor de suelo | ~3 € |
| **Cable micro-USB de datos + cargador USB** | Alimenta el nodo (cualquier cargador de móvil vale) | 0 € si tienes por casa |

> 💡 Las DevKit vienen en dos anchos y ambas valen: la de 30 pines deja hueco a los dos lados de la protoboard y la de 38 ocupa una pulgada exacta, tapando una fila del header. Los pines por defecto del firmware están elegidos para que las dos funcionen sin recablear — el detalle está en [02 · Montaje y cableado](02-montaje-y-cableado.md).

> ⚠️ **Compra el sensor de humedad CAPACITIVO, no el resistivo.** El resistivo (dos púas doradas tipo tenedor) se corroe en semanas dentro de la tierra húmeda y empieza a mentir. El capacitivo es una placa negra alargada sin metal expuesto y dura años.

## Recomendado (contexto ambiental)

| Pieza | Qué aporta | Precio aprox. |
|---|---|---|
| **DHT22 / AM2302** (módulo de 3 pines) | Temperatura y humedad del aire — para saber si la planta pasa frío o calor | 3–5 € |
| **BH1750** (módulo I2C) | Nivel de luz en lux — para saber si le llega suficiente luz | 2–3 € |

El firmware trata ambos como opcionales: si no los montas, se desactivan en la configuración y listo.

## Opcional

*   **Caja o tupper pequeño:** para proteger el ESP32 del agua de riego si la maceta está en exterior.

**Total por nodo completo: ~15–25 €.**

## Si quieres monitorizar varias plantas

Cada maceta lleva su propio nodo (ESP32 + sensor de suelo). El DHT22 y el BH1750 miden el ambiente de la habitación, así que basta con ponerlos en **uno** de los nodos de cada estancia: para los demás compra solo ESP32 + sensor de suelo (~8–12 € por planta extra).

## Si la maceta no tiene un enchufe cerca

Para nodos sin cables, alimentados con batería, **no compres otra DevKit**: su regulador y su chip USB gastan varios mA incluso durmiendo y vacían una batería en pocos días. La lista de compra de un nodo a batería (placa XIAO ESP32-C6 o FireBeetle 2 ESP32-E + LiPo pequeña, ~12–15 € más el sensor) y el porqué están en [05 · Nodos inalámbricos a batería](05-nodos-a-bateria.md).

**Siguiente paso:** [02 · Montaje y cableado](02-montaje-y-cableado.md).
