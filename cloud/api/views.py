import json

from django.conf import settings
from django.contrib.auth import authenticate
from rest_framework import status
from rest_framework.authentication import TokenAuthentication
from rest_framework.authtoken.models import Token
from rest_framework.decorators import (
    api_view,
    authentication_classes,
    permission_classes,
)
from rest_framework.permissions import AllowAny
from rest_framework.response import Response

from .models import Backup


def _tamano(data):
    """Bytes que ocupa el respaldo serializado."""
    return len(json.dumps(data, separators=(',', ':')).encode('utf-8'))


@api_view(['GET'])
@authentication_classes([])
@permission_classes([AllowAny])
def health(request):
    """Para saber si el contenedor está arriba (y para el monitoreo)."""
    return Response({'ok': True, 'servicio': 'cuanto-cloud'})


@api_view(['POST'])
@authentication_classes([])
@permission_classes([AllowAny])
def login(request):
    """Correo + contraseña → token. El usuario se crea a mano en el servidor."""
    email = (request.data.get('email') or '').strip().lower()
    password = request.data.get('password') or ''

    if not email or not password:
        return Response({'error': 'falta el correo o la contraseña'}, status=status.HTTP_400_BAD_REQUEST)

    # El usuario se guarda con el correo como username.
    user = authenticate(request, username=email, password=password)
    if user is None:
        # También se prueba con el correo tal cual, por si se creó con mayúsculas.
        user = authenticate(request, username=request.data.get('email', ''), password=password)

    if user is None or not user.is_active:
        return Response({'error': 'correo o contraseña incorrectos'}, status=status.HTTP_400_BAD_REQUEST)

    token, _ = Token.objects.get_or_create(user=user)
    backup = Backup.objects.filter(user=user).first()

    return Response({
        'token': token.key,
        'email': user.email or user.username,
        'updatedAt': backup.updated_at.isoformat() if backup else None,
        'bytes': _tamano(backup.data) if backup else 0,
    })


@api_view(['GET', 'PUT'])
def backup(request):
    """GET trae el respaldo; PUT lo reemplaza completo."""
    if request.method == 'GET':
        b = Backup.objects.filter(user=request.user).first()
        if not b:
            return Response({'data': None, 'updatedAt': None})
        return Response({
            'data': b.data,
            'updatedAt': b.updated_at.isoformat(),
            'bytes': _tamano(b.data),
        })

    data = request.data.get('data')
    if not isinstance(data, dict):
        return Response({'error': 'el respaldo tiene que ser un objeto JSON'}, status=status.HTTP_400_BAD_REQUEST)

    if _tamano(data) > settings.BACKUP_MAX_BYTES:
        return Response({'error': 'el respaldo es demasiado grande'}, status=status.HTTP_413_REQUEST_ENTITY_TOO_LARGE)

    b, _ = Backup.objects.update_or_create(user=request.user, defaults={'data': data})

    return Response({
        'updatedAt': b.updated_at.isoformat(),
        'bytes': _tamano(b.data),
    })
