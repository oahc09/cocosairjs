"""Original deterministic synthesized Rune Expedition sound assets. No external samples."""
import math, struct, wave
from pathlib import Path
R=22050
P=Path(__file__).resolve().parent/'assets'/'audio'
P.mkdir(parents=True,exist_ok=True)
def wav(name,length,f):
    n=int(R*length)
    with wave.open(str(P/(name+'.wav')),'wb') as w:
        w.setnchannels(1);w.setsampwidth(2);w.setframerate(R)
        w.writeframes(b''.join(struct.pack('<h',round(max(-0.95,min(.95,f(i/R)))*32767)) for i in range(n)))
def hz(note):return 440*2**((note-69)/12)
def sin(f,t):return math.sin(2*math.pi*f*t)
def envelope(t,d,a=.02,release=.08):return max(0,min(1,t/a,(d-t)/release))
def chord(t,notes,d,volume):
    if not 0<=t<d:return 0
    return volume*envelope(t,d,.03,.14)*sum(.78*sin(hz(n),t)+.15*sin(2*hz(n),t)+.07*sin(3*hz(n),t) for n in notes)/len(notes)
# An 8-second four-bar minor-mode original musical loop. Smooth attack/release across each phrase.
chords=((45,52,57,60),(41,48,53,57),(43,50,55,59),(40,47,52,55))
def bgm(t):
    bar=min(3,int(t/2));u=t-2*bar
    v=chord(u,chords[bar],2,.17)
    k=int(u/.5);d=u-k*.5;note=chords[bar][(k*3)%4]+12
    v+=chord(d,(note,),.5,.08)
    return v
wav('journey',8,bgm)
wav('choose',.18,lambda t: chord(t,(72,79),.18,.28))
wav('card',.25,lambda t: chord(t,(60,67,72),.25,.34))
wav('turn',.32,lambda t: chord(t,(50,57),.32,.28))
wav('reward',.65,lambda t: sum(chord(t-.12*i,(n,),.3,.24) for i,n in enumerate((60,64,67,72))))
wav('victory',1.4,lambda t: sum(chord(t-.22*i,(n,n+7),.48,.24) for i,n in enumerate((60,64,67,72,76))))
wav('defeat',.9,lambda t: sum(chord(t-.19*i,(n,),.32,.22) for i,n in enumerate((57,53,50,45))))
