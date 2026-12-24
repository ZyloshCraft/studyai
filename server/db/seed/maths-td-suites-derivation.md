# TD — Suites et dérivation

> **Consigne.** Traiter les quatre exercices sans calculatrice pour les questions numériques. Toute réponse doit être justifiée ; les résultats intermédiaires seront valorisés au barème.

## Exercice 1 — Suite arithmético-géométrique

On considère la suite $(u_n)$ définie par $u_0 = 2$ et, pour tout entier $n \in \mathbb{N}$ :

$$
u_{n+1} = \frac{1}{2}\,u_n + 3.
$$

1. Calculer $u_1$, $u_2$ et $u_3$.
2. On pose $v_n = u_n - 6$. Montrer que $(v_n)$ est une suite géométrique de raison $\frac{1}{2}$ et préciser son premier terme.
3. En déduire l'expression de $v_n$, puis de $u_n$, en fonction de $n$.
4. Déterminer la limite de $(u_n)$ quand $n \to +\infty$.
5. Déterminer le plus petit entier $n$ tel que $u_n \ge 5{,}99$.

<details>
<summary>Aide — question 2</summary>

Exprimez $v_{n+1}$ en fonction de $u_n$, puis remplacez $u_n$ par $v_n + 6$. Vous devez obtenir $v_{n+1} = \frac{1}{2}v_n$.

</details>

## Exercice 2 — Étude complète d'une fonction

Soit $f$ la fonction définie sur $\mathbb{R}$ par :

$$
f(x) = (x + 1)\,e^{-x}.
$$

1. Déterminer les limites de $f$ en $-\infty$ et en $+\infty$.
2. Montrer que, pour tout réel $x$, $f'(x) = -x\,e^{-x}$.
3. Dresser le tableau de variations de $f$ sur $\mathbb{R}$.
4. Déterminer une équation de la tangente $T$ à la courbe de $f$ au point d'abscisse $0$.
5. Discuter, suivant la valeur du réel $k$, le nombre de solutions de l'équation $f(x) = k$.

| $x$ | $-\infty$ | | $0$ | | $+\infty$ |
|:---:|:---:|:---:|:---:|:---:|:---:|
| Signe de $f'(x)$ | | $+$ | $0$ | $-$ | |
| Variations de $f$ | | $\nearrow$ | $1$ | $\searrow$ | |

## Exercice 3 — Probabilités conditionnelles

Une usine produit des stylos sur deux ateliers :

- l'atelier $A$ fournit $60\,\%$ de la production, dont $2\,\%$ de stylos défectueux ;
- l'atelier $B$ fournit le reste de la production, dont $5\,\%$ de stylos défectueux.

On prélève un stylo au hasard dans la production totale. On note $A$ l'événement « le stylo vient de l'atelier $A$ » et $D$ l'événement « le stylo est défectueux ».

1. Construire un arbre pondéré décrivant la situation.
2. Calculer $P(D)$. Interpréter le résultat dans le contexte de l'énoncé.
3. Sachant que le stylo est défectueux, quelle est la probabilité qu'il provienne de l'atelier $A$ ? Arrondir à $10^{-3}$.

> **Rappel.** Pour deux événements $A$ et $D$ de probabilités non nulles :
> $$P_D(A) = \frac{P(A \cap D)}{P(D)} \quad \text{et} \quad P(A \cap D) = P(A) \times P_A(D).$$

## Exercice 4 — Algorithme et seuil

On reprend la suite de l'exercice 1. Voici un algorithme écrit en Python :

```python
def seuil():
    u = 2.0
    n = 0
    while u < 5.99:
        u = 0.5 * u + 3
        n = n + 1
    return n, u


n, u = seuil()
print(n, round(u, 6))
```

1. Expliquer le rôle de la variable `n`.
2. Que affiche ce programme ? Justifier la réponse à l'aide des résultats de l'exercice 1.
3. Modifier le script pour qu'il affiche également la valeur de $|u_n - 6|$ et interpréter cette quantité.

<details>
<summary>Méthode — majorer une erreur</summary>

Pour comparer $u_n$ à sa limite $6$, on majore l'écart :

$$
|u_n - 6| = 4 \times \left(\frac{1}{2}\right)^n = 2^{2-n}.
$$

L'écart est divisé par deux à chaque rang : c'est la définition d'une convergence géométrique.

</details>
